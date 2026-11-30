import "reflect-metadata";
import { describe, expect, it, vi } from "vitest";
import { APPROVE_ALL_MAX, PricesService } from "./prices.service";

const day = (s: string) => new Date(`${s}T00:00:00Z`);

function setup(updated: { commodity_id: string; market_id: string; price_type: string; observed_at: Date }[], remaining = 0) {
  const sql = { many: vi.fn(async () => updated), one: vi.fn(async () => ({ n: remaining })) };
  const ingest = { onApproved: vi.fn() };
  const audit = { record: vi.fn() };
  const queue = { refreshAggregates: vi.fn() };
  const svc = new PricesService(sql as never, {} as never, ingest as never, {} as never, {} as never, {} as never, audit as never, queue as never);
  return { svc, sql, ingest, audit, queue };
}

const admin = { id: "a1", role: "admin", country: "GH" } as never;
const before = "2026-11-30T10:00:00.000Z";

describe("approve all in the review queue", () => {
  it("approves only what was waiting when the queue was loaded, in the chosen queue and country", async () => {
    const { svc, sql } = setup([]);
    await svc.approveAll({ status: "flagged", country: "GH", before }, admin, {} as never);
    const [text, params] = sql.many.mock.calls[0] as unknown as [string, unknown[]];
    expect(text).toContain("created_at <= $4");
    expect(text).toContain("AND o.status = $1");
    expect(params).toEqual(["flagged", "GH", "a1", before, APPROVE_ALL_MAX]);
  });
  it("an org admin only ever approves their own country, whatever they send", async () => {
    const { svc, sql } = setup([]);
    await svc.approveAll({ status: "pending", country: "NG", before }, { id: "o1", role: "org_admin", country: "GH" } as never, {} as never);
    expect((sql.many.mock.calls[0] as unknown as [string, unknown[]])[1][1]).toBe("GH");
  });
  it("evaluates alerts once per series and day, audits once and reports what's left", async () => {
    const r = { commodity_id: "c1", market_id: "m1", price_type: "wholesale", observed_at: day("2026-11-20") };
    const { svc, ingest, audit, queue } = setup([r, { ...r }, { ...r, market_id: "m2" }], 7);
    const res = await svc.approveAll({ status: "flagged", before }, admin, {} as never);
    expect(res).toEqual({ approved: 3, remaining: 7 });
    expect(ingest.onApproved).toHaveBeenCalledTimes(2);
    expect(audit.record).toHaveBeenCalledTimes(1);
    expect(audit.record.mock.calls[0]![0]).toMatchObject({ action: "price.review.approve_all", data: { approved: 3 } });
    expect(queue.refreshAggregates).not.toHaveBeenCalled(); // recent: the automatic refresh covers it
  });
  it("refreshes the charts' aggregates when it approves old history", async () => {
    const { svc, queue } = setup([{ commodity_id: "c1", market_id: "m1", price_type: "retail", observed_at: day("2026-05-04") }]);
    await svc.approveAll({ status: "pending", before }, admin, {} as never);
    expect(queue.refreshAggregates).toHaveBeenCalledWith({ from: "2026-05-04T00:00:00.000Z", to: "2026-05-05T00:00:00.000Z" });
  });
  it("does nothing (and audits nothing) when the queue is already empty", async () => {
    const { svc, audit } = setup([]);
    await expect(svc.approveAll({ status: "pending", before }, admin, {} as never)).resolves.toEqual({ approved: 0, remaining: 0 });
    expect(audit.record).not.toHaveBeenCalled();
  });
});
