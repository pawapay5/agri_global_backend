/**
 * One timeline for an order: status changes, shipment updates and documents, in time order. The order page builds it
 * from the order's events and updates; the shared tracking page gets it ready-made (already stripped of private data).
 */
export type TimelineEntry =
  | { kind: "status"; at: string; status: string; reason?: string | null }
  | { kind: "shipment"; at: string; carrier: string; trackingNumber: string; eta: string | null; note?: string | null }
  | { kind: "document"; at: string; documentKind: string };

type RawEvent = { from?: string | null; to?: string; reason?: string | null; at?: string };
type RawUpdate = { kind?: string; body?: Record<string, unknown>; at?: string };

/** Merges status events and updates (exported for tests). Entries without a time are dropped. */
export function orderTimeline(events: RawEvent[] = [], updates: RawUpdate[] = []): TimelineEntry[] {
  const out: TimelineEntry[] = [];
  for (const e of events) if (e.at && e.to) out.push({ kind: "status", at: e.at, status: e.to, reason: e.reason ?? null });
  for (const u of updates) {
    if (!u.at) continue;
    const b = u.body ?? {};
    if (u.kind === "shipment") out.push({ kind: "shipment", at: u.at, carrier: String(b.carrier ?? ""), trackingNumber: String(b.trackingNumber ?? ""), eta: (b.eta as string | null) ?? null, note: (b.note as string | null) ?? null });
    else if (u.kind === "document") out.push({ kind: "document", at: u.at, documentKind: String(b.kind ?? "other") });
  }
  return out.sort((a, b) => a.at.localeCompare(b.at));
}
