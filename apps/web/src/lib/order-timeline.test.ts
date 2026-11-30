import { describe, expect, it } from "vitest";
import { orderTimeline } from "./order-timeline";

describe("order timeline", () => {
  it("merges status changes, shipment updates and documents in time order", () => {
    const t = orderTimeline(
      [{ from: null, to: "pending_payment", at: "2026-11-20T10:00:00Z" }, { from: "accepted", to: "in_transit", at: "2026-12-01T09:00:00Z" }],
      [{ kind: "shipment", body: { carrier: "Maersk", trackingNumber: "MSKU1", eta: "2026-12-20" }, at: "2026-12-01T08:00:00Z" },
       { kind: "shipment", body: { carrier: "Maersk", trackingNumber: "MSKU1", eta: "2026-12-24" }, at: "2026-12-10T08:00:00Z" },
       { kind: "document", body: { kind: "bill_of_lading" }, at: "2026-12-01T08:30:00Z" }],
    );
    expect(t.map((e) => e.kind)).toEqual(["status", "shipment", "document", "status", "shipment"]);
    // The ETA change is kept, so the buyer sees it moved from the 20th to the 24th.
    expect(t.filter((e) => e.kind === "shipment").map((e) => (e as { eta: string }).eta)).toEqual(["2026-12-20", "2026-12-24"]);
    expect(t[0]).toMatchObject({ kind: "status", status: "pending_payment" });
  });
  it("skips entries without a time", () => {
    expect(orderTimeline([{ to: "accepted" }], [{ kind: "note", at: "2026-12-01T00:00:00Z" }])).toEqual([]);
  });
});
