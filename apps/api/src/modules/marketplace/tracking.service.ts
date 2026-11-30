import { Controller, Delete, Get, Header, HttpCode, Injectable, Param, ParseUUIDPipe, Post } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";
import { AuditService } from "../../common/audit/audit.service";
import { AuthUser, CurrentUser, Public } from "../../common/auth/auth.common";
import { randomToken } from "../../common/crypto/crypto";
import { Sql } from "../../common/db/database.module";
import { AppError } from "../../common/http/problem";

export const TOKEN_RE = /^[A-Za-z0-9_-]{20,64}$/;
const NOT_SHAREABLE = ["pending_payment", "cancelled"];

interface TrackRow {
  id: string; status: string; created_at: Date; trade_type: string; incoterm: string | null; destination_country: string | null; destination_port: string | null;
  seller_name: string | null; seller_country: string | null;
}

/**
 * What a shared tracking link shows (exported for tests): progress only. Prices, addresses, names of people, contact
 * details, documents and free-text notes are left out, because whoever holds the link can see it.
 */
export function publicView(o: TrackRow, items: { title: string; quantity: string; unit_code: string }[],
  shipment: { mode: string; carrier: string; tracking_number: string; tracking_url: string | null; departed_at: Date | null; eta: Date | null } | null,
  events: { to_status: string; created_at: Date }[], updates: { kind: string; body: Record<string, unknown>; created_at: Date }[]) {
  const timeline = [
    ...events.map((e) => ({ kind: "status" as const, status: e.to_status, at: e.created_at.toISOString() })),
    ...updates.filter((u) => u.kind === "shipment").map((u) => ({
      kind: "shipment" as const, carrier: String(u.body.carrier ?? ""), trackingNumber: String(u.body.trackingNumber ?? ""), eta: (u.body.eta as string | null) ?? null, at: u.created_at.toISOString() })),
    ...updates.filter((u) => u.kind === "document").map((u) => ({ kind: "document" as const, documentKind: String(u.body.kind ?? "other"), at: u.created_at.toISOString() })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  return {
    reference: o.id.slice(0, 8).toUpperCase(), status: o.status, placedAt: o.created_at.toISOString(),
    trade: { type: o.trade_type, incoterm: o.incoterm, destinationCountry: o.destination_country, destinationPort: o.destination_port },
    seller: { displayName: o.seller_name, country: o.seller_country },
    items: items.map((i) => ({ title: i.title, quantity: i.quantity, unit: i.unit_code })),
    shipment: shipment ? { mode: shipment.mode, carrier: shipment.carrier, trackingNumber: shipment.tracking_number, trackingUrl: shipment.tracking_url,
      departedAt: shipment.departed_at?.toISOString().slice(0, 10) ?? null, eta: shipment.eta?.toISOString().slice(0, 10) ?? null } : null,
    timeline,
  };
}

@Injectable()
export class TrackingService {
  constructor(private readonly sql: Sql, private readonly audit: AuditService) {}

  private async own(user: AuthUser, orderId: string) {
    const o = await this.sql.one<{ id: string; buyer_id: string; seller_id: string; status: string; tracking_token: string | null }>(
      `SELECT id, buyer_id, seller_id, status, tracking_token FROM orders WHERE id = $1`, [orderId]);
    if (!o || (o.buyer_id !== user.id && o.seller_id !== user.id && user.role !== "admin")) throw AppError.notFound("order");
    return o;
  }

  /** Creates the link (or returns the existing one). */
  async create(user: AuthUser, orderId: string) {
    const o = await this.own(user, orderId);
    if (NOT_SHAREABLE.includes(o.status)) throw AppError.conflict("order_state", "Tracking can be shared once the order is paid");
    let token = o.tracking_token;
    if (!token) {
      token = randomToken(18);
      await this.sql.exec(`UPDATE orders SET tracking_token = $2, tracking_token_created_at = now() WHERE id = $1`, [o.id, token]);
      await this.audit.record({ actorId: user.id, action: "order.tracking.share", entity: "order", entityId: o.id });
    }
    return { token, path: `/track/${token}` };
  }

  async revoke(user: AuthUser, orderId: string) {
    const o = await this.own(user, orderId);
    await this.sql.exec(`UPDATE orders SET tracking_token = NULL, tracking_token_created_at = NULL WHERE id = $1`, [o.id]);
    await this.audit.record({ actorId: user.id, action: "order.tracking.revoke", entity: "order", entityId: o.id });
  }

  async view(token: string) {
    if (!TOKEN_RE.test(token)) throw AppError.notFound("tracking");
    const o = await this.sql.one<TrackRow>(
      `SELECT o.id, o.status, o.created_at, o.trade_type, o.incoterm, o.destination_country, o.destination_port, sp.display_name AS seller_name, sp.country_iso2 AS seller_country
       FROM orders o LEFT JOIN seller_profiles sp ON sp.user_id = o.seller_id WHERE o.tracking_token = $1`, [token]);
    if (!o) throw AppError.notFound("tracking", "This tracking link isn't valid any more");
    const [items, shipment, events, updates] = await Promise.all([
      this.sql.many<{ title: string; quantity: string; unit_code: string }>(`SELECT title, quantity::text, unit_code FROM order_items WHERE order_id = $1`, [o.id]),
      this.sql.one<{ mode: string; carrier: string; tracking_number: string; tracking_url: string | null; departed_at: Date | null; eta: Date | null }>(
        `SELECT mode, carrier, tracking_number, tracking_url, departed_at, eta FROM order_shipments WHERE order_id = $1`, [o.id]),
      this.sql.many<{ to_status: string; created_at: Date }>(`SELECT to_status, created_at FROM order_events WHERE order_id = $1 ORDER BY id`, [o.id]),
      this.sql.many<{ kind: string; body: Record<string, unknown>; created_at: Date }>(`SELECT kind, body, created_at FROM order_updates WHERE order_id = $1 ORDER BY id`, [o.id]),
    ]);
    return publicView(o, items, shipment ?? null, events, updates);
  }
}

@ApiTags("marketplace")
@ApiBearerAuth()
@Controller("v1/marketplace/orders/:id/tracking-link")
export class TrackingLinkController {
  constructor(private readonly t: TrackingService) {}

  @Post() @HttpCode(200) @ApiOperation({ operationId: "market_order_tracking_link_create" })
  create(@CurrentUser() u: AuthUser, @Param("id", ParseUUIDPipe) id: string) { return this.t.create(u, id); }

  @Delete() @HttpCode(204) @ApiOperation({ operationId: "market_order_tracking_link_revoke" })
  async revoke(@CurrentUser() u: AuthUser, @Param("id", ParseUUIDPipe) id: string) { await this.t.revoke(u, id); }
}

@ApiTags("marketplace")
@Controller("v1/track")
export class PublicTrackingController {
  constructor(private readonly t: TrackingService) {}

  /** No sign-in: the token is the permission. Rate-limited so tokens can't be guessed by brute force (2^144 of them anyway). */
  @Public() @Throttle({ default: { limit: 30, ttl: 60_000 } }) @Get(":token") @Header("Cache-Control", "no-store") @Header("X-Robots-Tag", "noindex")
  @ApiOperation({ operationId: "public_order_tracking" })
  view(@Param("token") token: string) { return this.t.view(token); }
}
