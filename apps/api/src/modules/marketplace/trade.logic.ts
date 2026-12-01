import Decimal from "decimal.js";

/**
 * International trade rules (pure, unit-tested). Trade terms follow Incoterms 2020:
 *   EXW/FCA = the buyer's agent collects at the seller's premises or a named place; FOB = the seller loads on board at the
 *   named port (e.g. Tema); CIF/DAP = the seller pays freight to the buyer's port (CIF) or address (DAP), so a freight quote
 *   is needed before the deal can be agreed.
 */
export const INCOTERMS = ["EXW", "FCA", "FOB", "CIF", "DAP"] as const;
export type Incoterm = (typeof INCOTERMS)[number];
export const EXPORT_DOCS = ["phytosanitary", "certificate_of_origin", "quality_certificate", "fumigation", "organic"] as const;
export const ORDER_DOC_KINDS = ["commercial_invoice", "packing_list", "phytosanitary", "certificate_of_origin", "quality_certificate", "fumigation",
  "bill_of_lading", "airway_bill", "import_permit", "other"] as const;
export const SHIPMENT_MODES = ["sea", "air", "road", "courier"] as const;

/** Terms where the seller pays freight, so they must quote it. */
export const needsFreight = (t: string | null | undefined) => t === "CIF" || t === "DAP";
/** Terms where the goods leave from a port the listing must name. */
export const needsPort = (t: string | null | undefined) => t === "FOB" || t === "CIF";

export interface ExportListing { export_terms: string[]; export_min_qty: string | null; export_port: string | null; min_order_qty: string; quantity: string }
export interface ExportRequest { incoterm: string; destinationCountry?: string | null; quantity: string }

/** Why an export quote request can't be made, or null when it can (exported for tests). */
export function exportRequestProblem(l: ExportListing, r: ExportRequest): { code: string; detail: string } | null {
  if (!l.export_terms.length) return { code: "export_unavailable", detail: "This listing isn't offered for export" };
  if (!l.export_terms.includes(r.incoterm)) return { code: "incoterm_unavailable", detail: `This seller offers ${l.export_terms.join(", ")} only` };
  if (needsFreight(r.incoterm) && !r.destinationCountry) return { code: "destination_required", detail: "Choose the destination country so the seller can quote freight" };
  const min = new Decimal(l.export_min_qty ?? l.min_order_qty);
  if (new Decimal(r.quantity).lt(min)) return { code: "below_export_min", detail: `The minimum export order is ${min.toString()}` };
  if (new Decimal(r.quantity).gt(l.quantity)) return { code: "quantity_invalid", detail: `Only ${l.quantity} available` };
  return null;
}

/** A door-to-door deal can only be agreed once a freight amount is on the table (exported for tests). */
export const canAgree = (o: { incoterm: string | null; freight: string | null }) => !needsFreight(o.incoterm) || o.freight != null;

export interface TradeLine { offerIncoterm: string | null; offerDestination: string | null; offerDestinationPort: string | null; offerFreight: string | null }

/**
 * One order per seller: it's either domestic or one export deal (same terms and destination). Freight becomes the
 * order's delivery fee (exported for tests).
 */
export function tradeOf(lines: TradeLine[]): { type: "domestic" } | { type: "export"; incoterm: string; destination: string | null; port: string | null; freight: string } {
  const exp = lines.filter((l) => l.offerIncoterm);
  if (!exp.length) return { type: "domestic" };
  if (exp.length !== lines.length) throw new TradeError("mixed_trade_terms", "Export deals and local purchases from the same seller need separate checkouts");
  const first = exp[0]!;
  if (exp.some((l) => l.offerIncoterm !== first.offerIncoterm || l.offerDestination !== first.offerDestination)) {
    throw new TradeError("mixed_trade_terms", "Check out export deals with different terms or destinations separately");
  }
  const freight = exp.reduce((s, l) => s.plus(l.offerFreight ?? 0), new Decimal(0)).toFixed(2);
  return { type: "export", incoterm: first.offerIncoterm!, destination: first.offerDestination, port: first.offerDestinationPort, freight };
}

/** Orders at or above this total (in the order's currency) need a verified business buyer (exported for tests). */
export const needsBuyerCheck = (total: string, threshold: string | null | undefined) => threshold != null && new Decimal(total).gte(threshold);

export class TradeError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

/** Seller trust signals an overseas buyer sees (exported for tests). Dispute rate only once there's enough history to mean something. */
export function trustSummary(s: { completed: number; exportCompleted: number; disputed: number; total: number; since: Date }) {
  const enough = s.total >= 5;
  return {
    completedOrders: s.completed, exportOrdersCompleted: s.exportCompleted, memberSince: s.since.toISOString().slice(0, 10),
    disputeRatePct: enough ? Math.round((s.disputed / s.total) * 1000) / 10 : null,
  };
}

/**
 * The smallest amount a buyer may order right now: the seller's minimum, except once the stock left has fallen below it
 * (after earlier orders), when it's whatever is left, so the last lot can still be sold. Export minimums don't use this.
 */
export function effectiveMinOrder(min: string | number | null | undefined, available: string | number): Decimal {
  const m = new Decimal(min || 0), a = new Decimal(available || 0);
  return a.gt(0) && a.lt(m) ? a : m;
}

/** A listing's minimum order can't be more than the quantity for sale, or nobody could ever buy it. */
export function minOrderProblem(min: string | null | undefined, quantity: string, unit: string): { code: string; detail: string } | null {
  if (!min || !new Decimal(min).gt(quantity)) return null;
  return { code: "min_order_above_stock", detail: `The minimum order (${min} ${unit}) can't be more than the quantity available (${quantity} ${unit})` };
}
