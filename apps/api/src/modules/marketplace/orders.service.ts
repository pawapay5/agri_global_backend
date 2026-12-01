import { Injectable, Logger } from "@nestjs/common";
import Decimal from "decimal.js";
import type { PoolClient } from "pg";
import type { AuthUser } from "../../common/auth/auth.common";
import { AuditService } from "../../common/audit/audit.service";
import { Sql } from "../../common/db/database.module";
import { AppError } from "../../common/http/problem";
import { cursor } from "../../common/http/request-context";
import { QueueService } from "../../common/queue/queues";
import { commissionFor, CommissionRule, podCommission, refund, release, capture, split } from "../payments/ledger.logic";
import { LedgerService } from "../payments/ledger.service";
import { deliveryFee, DeliverySettings, splitCart, stockStatus } from "./marketplace.logic";
import { effectiveMinOrder, needsBuyerCheck, TradeError, tradeOf } from "./trade.logic";

const STATUS_TITLE: Record<string, string> = {
  paid_in_escrow: "paid into escrow", accepted: "accepted by the seller", in_transit: "on its way", delivered: "marked delivered", completed: "completed",
  cancelled: "cancelled", refunded: "refunded", disputed: "under dispute",
};
/** Plain-language line for an order status email, for the buyer or the seller (exported for tests). */
export function statusBody(to: string, forBuyer: boolean): string {
  const b: Record<string, string> = {
    paid_in_escrow: "Your payment is held in escrow. The seller has been asked to accept the order.",
    accepted: "The seller accepted your order and is preparing it.",
    in_transit: "Your order has been shipped. Open the order to see the carrier and tracking number.",
    delivered: "The seller marked your order delivered. Check the goods, then confirm delivery to release payment, or open a dispute if something is wrong.",
    completed: "Your order is complete and the payment has been released to the seller.",
    cancelled: "Your order was cancelled.", refunded: "Your order was cancelled and your payment is being refunded.",
    disputed: "Your order is under dispute. An AgriPrice admin will review it.",
  };
  const s: Record<string, string> = {
    paid_in_escrow: "The buyer paid into escrow. Accept the order to start preparing it.",
    accepted: "You accepted this order.", in_transit: "The order is marked as shipped.",
    delivered: "The order is marked delivered. Payment is released when the buyer confirms, or automatically after the waiting period.",
    completed: "The buyer confirmed delivery. The payment is now in your wallet.",
    cancelled: "This order was cancelled.", refunded: "This order was cancelled and the buyer is being refunded.",
    disputed: "The buyer opened a dispute. An AgriPrice admin will review it.",
  };
  return (forBuyer ? b : s)[to] ?? `The order is now ${to.replace(/_/g, " ")}.`;
}

export const DEFAULT_BUYER_CHECK_TOTAL = process.env.BUYER_CHECK_MIN_TOTAL || "50000";
import { ActorRole, DEFAULT_MACHINE_CONFIG, MachineConfig, OrderAction, OrderStatus, PaymentMethod, roleOn, transition, TransitionError } from "./order.machine";

interface OrderRow {
  id: string; checkout_id: string; buyer_id: string; seller_id: string; country_iso2: string; category_id: string | null; currency: string; status: OrderStatus;
  subtotal: string; delivery_fee: string; commission: string; total: string; payment_method: PaymentMethod; delivery_option: string; delivery_address: unknown;
  state_deadline_at: Date | null; version: number; created_at: Date;
  trade_type?: string; incoterm?: string | null; destination_country?: string | null; destination_port?: string | null; tracking_token?: string | null;
}

const ACTIONS: OrderAction[] = ["accept", "ship", "deliver", "confirm", "collect_cash", "cancel", "dispute"];

@Injectable()
export class OrdersService {
  private readonly log = new Logger(OrdersService.name);
  constructor(private readonly sql: Sql, private readonly ledger: LedgerService, private readonly queue: QueueService, private readonly audit: AuditService) {}

  async machineConfig(country: string): Promise<MachineConfig> {
    const c = await this.sql.one<{ config: { order_timeouts?: Partial<MachineConfig> } }>(`SELECT config FROM countries WHERE iso2 = $1`, [country]);
    return { ...DEFAULT_MACHINE_CONFIG, ...(c?.config.order_timeouts ?? {}) };
  }

  allowedActions(o: Pick<OrderRow, "status" | "payment_method">, role: ActorRole | null): string[] {
    if (!role) return [];
    return ACTIONS.filter((a) => { try { transition({ status: o.status, paymentMethod: o.payment_method }, a, role); return true; } catch { return false; } });
  }

  async dto(o: OrderRow, viewer: AuthUser) {
    const role = roleOn(o, viewer.id, viewer.role === "admin");
    const [items, events, dispute] = await Promise.all([
      this.sql.many<{ listing_id: string; title: string; quantity: string; unit_code: string; price_per_unit: string; line_total: string }>(`SELECT * FROM order_items WHERE order_id = $1`, [o.id]),
      this.sql.many<{ from_status: string | null; to_status: string; actor_role: string; reason: string | null; created_at: Date }>(`SELECT from_status, to_status, actor_role, reason, created_at FROM order_events WHERE order_id = $1 ORDER BY id`, [o.id]),
      this.sql.one<{ id: string }>(`SELECT id FROM disputes WHERE order_id = $1`, [o.id]),
    ]);
    return {
      id: o.id, checkoutId: o.checkout_id, buyerId: o.buyer_id, sellerId: o.seller_id, status: o.status, currency: o.currency,
      subtotal: o.subtotal, deliveryFee: o.delivery_fee, commission: role === "buyer" ? undefined : o.commission, total: o.total,
      paymentMethod: o.payment_method, deliveryOption: o.delivery_option, stateDeadlineAt: o.state_deadline_at?.toISOString() ?? null,
      allowedActions: this.allowedActions(o, role), version: o.version,
      items: items.map((i) => ({ listingId: i.listing_id, title: i.title, quantity: i.quantity, unit: i.unit_code, pricePerUnit: i.price_per_unit, lineTotal: i.line_total })),
      events: events.map((e) => ({ from: e.from_status, to: e.to_status, actor: e.actor_role, reason: e.reason, at: e.created_at.toISOString() })),
      disputeId: dispute?.id ?? null, createdAt: o.created_at.toISOString(),
      trade: { type: o.trade_type ?? "domestic", incoterm: o.incoterm ?? null, destinationCountry: o.destination_country ?? null, destinationPort: o.destination_port ?? null },
      trackingPath: role && o.tracking_token ? `/track/${o.tracking_token}` : null,
      ...(await this.tracking(o, role)),
    };
  }

  /** Shipment, trade documents, updates and the counterpart's trust signals for the order page. */
  private async tracking(o: OrderRow, role: ActorRole | null) {
    const [shipment, docs, updates, buyer, seller] = await Promise.all([
      this.sql.one<{ mode: string; carrier: string; tracking_number: string; tracking_url: string | null; departed_at: Date | null; eta: Date | null; updated_at: Date }>(
        `SELECT mode, carrier, tracking_number, tracking_url, departed_at, eta, updated_at FROM order_shipments WHERE order_id = $1`, [o.id]),
      this.sql.many<{ id: string; kind: string; file_name: string; size_bytes: number; uploaded_by: string | null; created_at: Date }>(
        `SELECT id, kind, file_name, size_bytes, uploaded_by, created_at FROM order_documents WHERE order_id = $1 ORDER BY created_at`, [o.id]),
      this.sql.many<{ kind: string; body: Record<string, unknown>; actor_role: string; created_at: Date }>(
        `SELECT kind, body, actor_role, created_at FROM order_updates WHERE order_id = $1 ORDER BY id`, [o.id]),
      role === "seller" || role === "admin" ? this.sql.one<{ full_name: string | null; residence: string | null; since: Date; status: string | null; company: string | null; company_country: string | null; completed: number }>(
        `SELECT u.full_name, coalesce(u.residence_country, u.country_iso2) AS residence, u.created_at AS since, bv.status, bv.company_name AS company, bv.company_country,
                (SELECT count(*)::int FROM orders x WHERE x.buyer_id = u.id AND x.status = 'completed') AS completed
         FROM users u LEFT JOIN buyer_verifications bv ON bv.user_id = u.id WHERE u.id = $1`, [o.buyer_id]) : Promise.resolve(null),
      role === "buyer" || role === "admin" ? this.sql.one<{ display_name: string; verified: boolean }>(`SELECT display_name, kyc_status = 'verified' AS verified FROM seller_profiles WHERE user_id = $1`, [o.seller_id]) : Promise.resolve(null),
    ]);
    return {
      shipment: shipment ? { mode: shipment.mode, carrier: shipment.carrier, trackingNumber: shipment.tracking_number, trackingUrl: shipment.tracking_url,
        departedAt: shipment.departed_at?.toISOString().slice(0, 10) ?? null, eta: shipment.eta?.toISOString().slice(0, 10) ?? null, updatedAt: shipment.updated_at.toISOString() } : null,
      documents: docs.map((d) => ({ id: d.id, kind: d.kind, fileName: d.file_name, sizeBytes: d.size_bytes, uploadedBy: d.uploaded_by === o.seller_id ? "seller" : d.uploaded_by === o.buyer_id ? "buyer" : "admin", createdAt: d.created_at.toISOString() })),
      updates: updates.map((u) => ({ kind: u.kind, body: u.body, actor: u.actor_role, at: u.created_at.toISOString() })),
      buyer: buyer ? { name: buyer.full_name, country: buyer.residence, memberSince: buyer.since.toISOString().slice(0, 10), completedOrders: buyer.completed,
        business: buyer.status === "verified" ? { company: buyer.company, country: buyer.company_country } : null } : null,
      seller: seller ? { displayName: seller.display_name, verified: seller.verified } : null,
    };
  }

  async get(user: AuthUser, id: string) {
    const o = await this.sql.one<OrderRow>(`SELECT * FROM orders WHERE id = $1`, [id]);
    if (!o || !roleOn(o, user.id, user.role === "admin")) throw AppError.notFound("order");
    return this.dto(o, user);
  }

  async list(user: AuthUser, q: { role: "buyer" | "seller"; status?: string; cursor?: string; limit: number }) {
    const c = cursor.decode<{ t: string; id: string }>(q.cursor);
    const rows = await this.sql.many<OrderRow>(
      `SELECT * FROM orders WHERE ${q.role === "seller" ? "seller_id" : "buyer_id"} = $1 AND ($2::text IS NULL OR status = $2)
         AND ($3::timestamptz IS NULL OR (created_at, id) < ($3, $4::uuid)) ORDER BY created_at DESC, id DESC LIMIT $5`,
      [user.id, q.status ?? null, c?.t ?? null, c?.id ?? null, q.limit + 1]);
    const page = rows.slice(0, q.limit); const last = page[page.length - 1];
    return { data: await Promise.all(page.map((o) => this.dto(o, user))), nextCursor: rows.length > q.limit && last ? cursor.encode({ t: last.created_at.toISOString(), id: last.id }) : null };
  }

  // ── checkout ──
  async checkout(user: AuthUser, d: { paymentMethod: PaymentMethod; delivery: { sellerId: string; option: "pickup" | "standard" | "express" }[]; address?: unknown }, idempotencyKey?: string) {
    if (idempotencyKey) {
      const prev = await this.sql.one<{ id: string }>(`SELECT id FROM checkouts WHERE buyer_id = $1 AND idempotency_key = $2`, [user.id, idempotencyKey]);
      if (prev) return this.checkoutResult(user, prev.id);
    }
    const lines = await this.sql.many<{ listing_id: string; seller_id: string; currency: string; quantity: string; cart_qty: string; price_per_unit: string; offer_price: string | null; offer_qty: string | null;
      offer_id: string | null; title: string; unit_code: string; category_id: string | null; type: "product" | "service"; status: string; min_order_qty: string; country_iso2: string; delivery_settings: DeliverySettings;
      incoterm: string | null; destination_country: string | null; destination_port: string | null; freight: string | null; export_min_qty: string | null }>(
      `SELECT ci.listing_id, l.seller_id, l.currency, l.quantity::text, ci.quantity::text AS cart_qty, l.price_per_unit::text, o.price_per_unit::text AS offer_price, o.quantity::text AS offer_qty,
              ci.offer_id, l.title, l.unit_code, l.category_id, l.type, l.status, l.min_order_qty::text, l.country_iso2, sp.delivery_settings,
              o.incoterm, o.destination_country, o.destination_port, o.freight::text, l.export_min_qty::text
       FROM cart_items ci JOIN listings l ON l.id = ci.listing_id JOIN seller_profiles sp ON sp.user_id = l.seller_id
       LEFT JOIN offers o ON o.id = ci.offer_id AND o.status = 'accepted' AND o.buyer_id = $1 AND o.expires_at > now()
       WHERE ci.user_id = $1`, [user.id]);
    if (!lines.length) throw AppError.unprocessable("cart_empty", "Your cart is empty");
    for (const l of lines) {
      if (l.seller_id === user.id) throw AppError.unprocessable("own_listing", `You can't buy your own listing "${l.title}"`);
      if (!["active", "low_stock"].includes(l.status)) throw AppError.conflict("listing_unavailable", `"${l.title}" is no longer available`);
      if (l.offer_id && !l.offer_price) throw AppError.conflict("offer_expired", `The accepted offer for "${l.title}" has expired`);
      const qty = new Decimal(l.offer_qty ?? l.cart_qty);
      // Export orders keep their minimum; at home the last lot can be bought even when it's under the minimum.
      const min = l.incoterm ? new Decimal(l.export_min_qty ?? l.min_order_qty) : effectiveMinOrder(l.min_order_qty, l.quantity);
      if (qty.lt(min)) throw AppError.unprocessable("below_min_order", `"${l.title}" has a minimum order of ${min.toString()} ${l.unit_code}`);
      if (qty.gt(l.quantity)) throw AppError.conflict("insufficient_stock", `Only ${l.quantity} ${l.unit_code} of "${l.title}" left`);
    }
    const country = lines[0]!.country_iso2;
    const cfg = await this.sql.one<{ config: { pod_max_total?: string; pod_enabled?: boolean; buyer_check_total?: string } }>(`SELECT config FROM countries WHERE iso2 = $1`, [country]);
    const buyerCheck = await this.sql.one<{ status: string }>(`SELECT status FROM buyer_verifications WHERE user_id = $1`, [user.id]);
    const rules = (await this.sql.many<{ category_id: string | null; listing_type: "product" | "service" | null; rate_pct: string; min_fee: string; max_fee: string | null }>(
      `SELECT category_id, listing_type, rate_pct::text, min_fee::text, max_fee::text FROM commission_rules WHERE country_iso2 = $1 AND active`, [country]))
      .map<CommissionRule>((r) => ({ categoryId: r.category_id, listingType: r.listing_type, ratePct: r.rate_pct, minFee: r.min_fee, maxFee: r.max_fee }));

    const groups = splitCart(lines.map((l) => ({
      listingId: l.listing_id, sellerId: l.seller_id, currency: l.currency, quantity: l.offer_qty ?? l.cart_qty, pricePerUnit: l.offer_price ?? l.price_per_unit,
      title: l.title, unit: l.unit_code, categoryId: l.category_id, type: l.type, offerId: l.offer_price ? l.offer_id : null,
    })));
    const mcfg = await this.machineConfig(country);
    const now = new Date();

    const checkoutId = await this.sql.tx(async (c) => {
      const plan = groups.map((g) => {
        const sellerLines = lines.filter((l) => l.seller_id === g.sellerId);
        let trade: ReturnType<typeof tradeOf>;
        try {
          trade = tradeOf(sellerLines.map((l) => ({ offerIncoterm: l.offer_price ? l.incoterm : null, offerDestination: l.destination_country, offerDestinationPort: l.destination_port, offerFreight: l.freight })));
        } catch (e) {
          if (e instanceof TradeError) throw AppError.unprocessable(e.code, e.message);
          throw e;
        }
        const commission = g.lines.reduce((s, l) => s.plus(commissionFor(l.lineTotal, rules, l.categoryId, l.type)), new Decimal(0)).toFixed(2);
        if (trade.type === "export") {
          // Freight agreed in the quote is the delivery fee; the buyer's agent or the seller moves the goods per the terms.
          const total = new Decimal(g.subtotal).plus(trade.freight).toFixed(2);
          return { g, choice: "export" as const, fee: trade.freight, commission, total, trade };
        }
        const choice = d.delivery.find((x) => x.sellerId === g.sellerId)?.option ?? "pickup";
        const fee = deliveryFee(sellerLines[0]!.delivery_settings, choice, g.subtotal);
        if (!fee.ok) throw AppError.unprocessable("delivery_unavailable", `This seller doesn't offer ${choice} delivery`);
        const total = new Decimal(g.subtotal).plus(fee.fee).toFixed(2);
        return { g, choice, fee: fee.fee, commission, total, trade };
      });
      if (d.paymentMethod === "pay_on_delivery" && plan.some((p) => p.trade.type === "export")) {
        throw AppError.unprocessable("pod_unavailable", "Pay on delivery isn't available for export orders. Pay by card or mobile money into escrow.");
      }
      // Large orders need a business buyer an admin has checked, so sellers can trust who they're shipping to.
      const threshold = cfg?.config.buyer_check_total ?? DEFAULT_BUYER_CHECK_TOTAL;
      if (buyerCheck?.status !== "verified" && plan.some((p) => needsBuyerCheck(p.total, threshold))) {
        throw AppError.forbidden("buyer_verification_required", `Orders of ${threshold} ${groups[0]!.currency} or more need a verified business account. Add your company details in Settings.`);
      }
      if (d.paymentMethod === "pay_on_delivery") {
        if (cfg?.config.pod_enabled === false) throw AppError.unprocessable("pod_unavailable", "Pay on delivery isn't available in this country");
        const max = cfg?.config.pod_max_total ?? "2000";
        if (plan.some((p) => new Decimal(p.total).gt(max))) throw AppError.unprocessable("pod_limit", `Pay on delivery is limited to ${max} per order`);
      }
      const grand = plan.reduce((s, p) => s.plus(p.total), new Decimal(0)).toFixed(2);
      const ch = await c.query<{ id: string }>(`INSERT INTO checkouts (buyer_id, currency, total, idempotency_key) VALUES ($1,$2,$3,$4) RETURNING id`,
        [user.id, groups[0]!.currency, grand, idempotencyKey ?? null]);
      for (const p of plan) {
        const deadline = new Date(now.getTime() + (d.paymentMethod === "pay_on_delivery" ? mcfg.acceptTimeoutHours * 3_600_000 : mcfg.paymentTimeoutMin * 60_000));
        const o = await c.query<{ id: string }>(
          `INSERT INTO orders (checkout_id, buyer_id, seller_id, country_iso2, category_id, currency, subtotal, delivery_fee, commission, total, payment_method, delivery_option, delivery_address, state_deadline_at,
             trade_type, incoterm, destination_country, destination_port)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING id`,
          [ch.rows[0]!.id, user.id, p.g.sellerId, country, p.g.lines[0]!.categoryId, p.g.currency, p.g.subtotal, p.fee, p.commission, p.total, d.paymentMethod, p.choice,
            p.choice === "pickup" ? null : JSON.stringify(d.address ?? null), deadline,
            p.trade.type, p.trade.type === "export" ? p.trade.incoterm : null, p.trade.type === "export" ? p.trade.destination : null, p.trade.type === "export" ? p.trade.port : null]);
        for (const l of p.g.lines) {
          await c.query(`INSERT INTO order_items (order_id, listing_id, offer_id, title, quantity, unit_code, price_per_unit, line_total) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
            [o.rows[0]!.id, l.listingId, l.offerId, l.title, l.quantity, l.unit, l.pricePerUnit, l.lineTotal]);
          // Reserve stock atomically; a concurrent buyer may have taken it.
          const r = await c.query(`UPDATE listings SET quantity = quantity - $2 WHERE id = $1 AND quantity >= $2 AND status IN ('active','low_stock')`, [l.listingId, l.quantity]);
          if (!r.rowCount) throw AppError.conflict("insufficient_stock", `"${l.title}" just sold out`);
          await this.refreshStock(c, l.listingId);
          if (l.offerId) await c.query(`UPDATE offers SET status = 'used' WHERE id = $1`, [l.offerId]);
        }
        await c.query(`INSERT INTO order_events (order_id, to_status, actor_id, actor_role) VALUES ($1, 'pending_payment', $2, 'buyer')`, [o.rows[0]!.id, user.id]);
      }
      await c.query(`DELETE FROM cart_items WHERE user_id = $1`, [user.id]);
      return ch.rows[0]!.id;
    });

    for (const g of groups) {
      await this.queue.dispatch({ userId: g.sellerId, category: "market_update", templateKey: "order.new", params: { title: "New order", body: `You have a new order (${g.currency} ${g.subtotal}).` },
        data: { checkoutId }, dedupeKey: `order_new:${checkoutId}:${g.sellerId}` });
    }
    await this.audit.record({ actorId: user.id, action: "order.checkout", entity: "checkout", entityId: checkoutId, data: { orders: groups.length, method: d.paymentMethod } });
    return this.checkoutResult(user, checkoutId);
  }

  private async checkoutResult(user: AuthUser, checkoutId: string) {
    const ch = await this.sql.one<{ total: string; currency: string }>(`SELECT total::text, currency FROM checkouts WHERE id = $1 AND buyer_id = $2`, [checkoutId, user.id]);
    const orders = await this.sql.many<OrderRow>(`SELECT * FROM orders WHERE checkout_id = $1 ORDER BY created_at`, [checkoutId]);
    return { checkoutId, total: ch!.total, currency: ch!.currency, orders: await Promise.all(orders.map((o) => this.dto(o, user))) };
  }

  async refreshStock(c: PoolClient, listingId: string) {
    const l = (await c.query<{ quantity: string; low_stock_threshold: string | null; status: string }>(`SELECT quantity, low_stock_threshold, status FROM listings WHERE id = $1`, [listingId])).rows[0];
    if (!l) return;
    const next = stockStatus(Number(l.quantity), l.low_stock_threshold == null ? null : Number(l.low_stock_threshold), l.status);
    if (next !== l.status) await c.query(`UPDATE listings SET status = $2 WHERE id = $1`, [listingId, next]);
  }

  // ── transitions ──
  async transitionAs(user: AuthUser, id: string, d: { action: OrderAction; reason?: string; disputeReason?: string; expectedVersion?: number }) {
    const o = await this.sql.one<OrderRow>(`SELECT * FROM orders WHERE id = $1`, [id]);
    const role = o && roleOn(o, user.id, false);
    if (!o || !role) throw AppError.notFound("order");
    if (d.action === "dispute" && !d.disputeReason) throw AppError.unprocessable("dispute_reason_required", "Choose a dispute reason");
    await this.apply(id, d.action, { userId: user.id, role }, { reason: d.reason, disputeReason: d.disputeReason, expectedVersion: d.expectedVersion });
    return this.get(user, id);
  }

  async apply(orderId: string, action: OrderAction, actor: { userId: string | null; role: ActorRole },
    opts: { reason?: string; disputeReason?: string; expectedVersion?: number; refundAmount?: string; paymentId?: string } = {}) {
    const after: (() => Promise<unknown>)[] = [];
    const result = await this.sql.tx(async (c) => {
      const o = (await c.query<OrderRow>(`SELECT * FROM orders WHERE id = $1 FOR UPDATE`, [orderId])).rows[0];
      if (!o) throw AppError.notFound("order");
      if (opts.expectedVersion != null && opts.expectedVersion !== o.version) throw AppError.conflict("order_changed", "The order changed; refresh and try again");
      const cfg = await this.machineConfig(o.country_iso2);
      let t;
      try { t = transition({ status: o.status, paymentMethod: o.payment_method }, action, actor.role, new Date(), cfg); }
      catch (e) { if (e instanceof TransitionError) throw AppError.conflict(e.code, e.message); throw e; }
      if (o.trade_type === "export" && action === "ship") {
        // Overseas buyers track the goods themselves, so an export can't be marked shipped without carrier and tracking number.
        const sh = (await c.query<{ eta: Date | null }>(`SELECT eta FROM order_shipments WHERE order_id = $1`, [o.id])).rows[0];
        if (!sh) throw AppError.unprocessable("shipment_required", "Add the carrier and tracking number before marking this export as shipped");
        
        if (sh.eta && t.deadline) t = { ...t, deadline: new Date(Math.max(t.deadline.getTime(), sh.eta.getTime() + 7 * 86_400_000)) };
      }

      const ts: Record<string, string> = { paid_in_escrow: "paid_at", accepted: "accepted_at", in_transit: "shipped_at", delivered: "delivered_at", completed: "completed_at", cancelled: "cancelled_at", refunded: "cancelled_at" };
      await c.query(`UPDATE orders SET status = $2, state_deadline_at = $3, version = version + 1${ts[t.to] ? `, ${ts[t.to]} = now()` : ""} WHERE id = $1`, [o.id, t.to, t.deadline]);
      await c.query(`INSERT INTO order_events (order_id, from_status, to_status, actor_id, actor_role, reason) VALUES ($1,$2,$3,$4,$5,$6)`,
        [o.id, o.status, t.to, actor.userId, actor.role, opts.reason ?? opts.disputeReason ?? null]);

      const pay = (await c.query<{ id: string; provider: string; amount: string }>(
        `SELECT id, provider, amount::text FROM payments WHERE order_id = $1 AND status IN ('succeeded','partially_refunded') ORDER BY created_at DESC LIMIT 1`, [o.id])).rows[0];

      for (const eff of t.effects) {
        if (eff === "capture_to_escrow") {
          const p = opts.paymentId ? (await c.query<{ id: string; provider: string; amount: string }>(`SELECT id, provider, amount::text FROM payments WHERE id = $1`, [opts.paymentId])).rows[0] : pay;
          if (!p) throw new Error("capture without a succeeded payment");
          await this.ledger.post("payment_captured", `capture:${p.id}`, capture(p.provider, o.currency, p.amount), { orderId: o.id, paymentId: p.id }, c);
        } else if (eff === "release_escrow" && !t.effects.includes("refund_partial")) {
          await this.ledger.post("escrow_release", `release:${o.id}`, release(o.seller_id, o.currency, o.total, o.commission), { orderId: o.id }, c);
        } else if (eff === "refund_partial") {
          if (!pay || !opts.refundAmount) throw AppError.unprocessable("refund_amount_required", "Provide the refund amount for a split decision");
          const s = split(pay.provider, o.seller_id, o.currency, o.total, opts.refundAmount, o.commission);
          await this.ledger.post("refund", `refund:${o.id}`, s.refund, { orderId: o.id, paymentId: pay.id, memo: "split" }, c);
          await this.ledger.post("escrow_release", `release:${o.id}`, s.release, { orderId: o.id, memo: "split" }, c);
          await c.query(`UPDATE orders SET commission = $2 WHERE id = $1`, [o.id, s.commission]);
          after.push(() => this.queue.raw("commerce", "refund-execute", { orderId: o.id, paymentId: pay.id, amount: new Decimal(opts.refundAmount!).toFixed(2) }, `refund_${o.id}`));
        } else if (eff === "refund_full") {
          if (pay) {
            await this.ledger.post("refund", `refund:${o.id}`, refund(pay.provider, o.currency, pay.amount), { orderId: o.id, paymentId: pay.id }, c);
            after.push(() => this.queue.raw("commerce", "refund-execute", { orderId: o.id, paymentId: pay.id, amount: pay.amount }, `refund_${o.id}`));
          }
        } else if (eff === "charge_pod_commission") {
          await this.ledger.post("adjustment", `podfee:${o.id}`, podCommission(o.seller_id, o.currency, o.commission), { orderId: o.id, memo: "pay-on-delivery commission" }, c);
        } else if (eff === "restock") {
          const items = (await c.query<{ listing_id: string; quantity: string }>(`SELECT listing_id, quantity::text FROM order_items WHERE order_id = $1`, [o.id])).rows;
          for (const it of items) {
            await c.query(`UPDATE listings SET quantity = quantity + $2, status = CASE WHEN status = 'sold_out' THEN 'active' ELSE status END WHERE id = $1`, [it.listing_id, it.quantity]);
            await this.refreshStock(c, it.listing_id);
          }
        }
      }
      if (t.to === "disputed") {
        await c.query(`INSERT INTO disputes (order_id, opened_by, reason, description) VALUES ($1,$2,$3,$4) ON CONFLICT (order_id) DO NOTHING`,
          [o.id, actor.userId ?? o.buyer_id, opts.disputeReason ?? "other", opts.reason ?? (actor.role === "system" ? "Opened automatically after a timeout" : "")]);
      }
      return { order: o, to: t.to };
    });

    const { order, to } = result;
    for (const f of after) await f().catch((e) => this.log.error({ err: e, orderId }, "post-commit job failed"));
    
    const notify = (userId: string) => this.queue.dispatch({
      userId, category: "market_update", templateKey: "order.status", channels: ["email", "push", "in_app"],
      params: { title: `Order ${orderId.slice(0, 8)}: ${STATUS_TITLE[to] ?? to.replace(/_/g, " ")}`, body: statusBody(to, userId === order.buyer_id) },
      data: { orderId, link: `/app/marketplace/orders/${orderId}` }, dedupeKey: `order_status:${orderId}:${to}:${userId}`,
    });
    if (actor.role !== "buyer") await notify(order.buyer_id);
    if (actor.role !== "seller") await notify(order.seller_id);
    await this.audit.record({ actorId: actor.userId, action: `order.${action}`, entity: "order", entityId: orderId, data: { from: order.status, to, role: actor.role } });
    return to;
  }

  async review(user: AuthUser, orderId: string, d: { rating: number; comment?: string }) {
    const o = await this.sql.one<OrderRow>(`SELECT * FROM orders WHERE id = $1`, [orderId]);
    if (!o || o.buyer_id !== user.id) throw AppError.notFound("order");
    if (o.status !== "completed") throw AppError.unprocessable("order_not_completed", "You can review only after the order is completed");
    const r = await this.sql.one<{ id: string }>(
      `INSERT INTO reviews (order_id, reviewer_id, seller_id, rating, comment) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (order_id, reviewer_id) DO NOTHING RETURNING id`,
      [o.id, user.id, o.seller_id, d.rating, d.comment ?? null]);
    if (!r) throw AppError.conflict("already_reviewed", "You already reviewed this order");
    await this.sql.exec(
      `UPDATE seller_profiles SET rating_avg = s.avg, rating_count = s.n FROM (SELECT avg(rating)::numeric(3,2) AS avg, count(*)::int AS n FROM reviews WHERE seller_id = $1) s WHERE user_id = $1`, [o.seller_id]);
    return { id: r.id, orderId, rating: d.rating, comment: d.comment ?? null };
  }

  /** Timeout sweep (scheduler): every order whose state deadline passed gets a system `timeout`. */
  async sweepTimeouts(limit = 200): Promise<number> {
    const due = await this.sql.many<{ id: string }>(
      `SELECT id FROM orders WHERE state_deadline_at <= now() AND status NOT IN ('completed','cancelled','refunded','disputed') ORDER BY state_deadline_at LIMIT $1`, [limit]);
    let n = 0;
    for (const { id } of due) {
      try { await this.apply(id, "timeout", { userId: null, role: "system" }); n++; }
      catch (e) { this.log.warn({ orderId: id, err: (e as Error).message }, "timeout transition skipped"); }
    }
    return n;
  }
}
