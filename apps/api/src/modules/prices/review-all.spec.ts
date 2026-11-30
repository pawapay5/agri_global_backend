import "reflect-metadata";
import { describe, expect, it, vi } from "vitest";
import { PricesService, REVIEW_ALL_MAX } from "./prices.service";

const day = (s: string) => new Date(`${s}T00:00:00Z`);

function setup(updated: { commodity_id: string; market_id: string; price_type: string; observed_at: Date; country_iso2?: string }[], remaining = 0) {
  const sql = { many: vi.fn(async () => updated), one: vi.fn(async () => ({ n: remaining })), exec: vi.fn(async (_q: string, _p: unknown[]) => undefined) };
  const ingest = { onApproved: vi.fn() };
  const audit = { record: vi.fn() };
  const queue = { refreshAggregates: vi.fn() };
  const svc = new PricesService(sql as never, {} as never, ingest as never, {} as never, {} as never, {} as never, audit as never, queue as never);
  return { svc, sql, ingest, audit, queue };
}

const admin = { id: "a1", role: "admin", country: "GH" } as never;
const before = "2026-11-30T10:00:00.000Z";
const params = (sql: ReturnType<typeof setup>["sql"]) => (sql.many.mock.calls[0] as unknown as [string, unknown[]]);

describe("approve all in the review queue", () => {
  it("approves only what was waiting when the queue was loaded, in the chosen queue and country", async () => {
    const { svc, sql } = setup([]);
    await svc.reviewAll({ action: "approve", status: "flagged", country: "GH", before }, admin, {} as never);
    const [text, p] = params(sql);
    expect(text).toContain("created_at <= $4");
    expect(text).toContain("AND o.status = $1");
    expect(p.slice(0, 6)).toEqual(["flagged", "GH", "a1", before, REVIEW_ALL_MAX, "approved"]);
  });
  it("an org admin only ever reviews their own country, whatever they send", async () => {
    const { svc, sql } = setup([]);
    await svc.reviewAll({ action: "approve", status: "pending", country: "NG", before }, { id: "o1", role: "org_admin", country: "GH" } as never, {} as never);
    expect(params(sql)[1][1]).toBe("GH");
  });
  it("evaluates alerts once per series and day, audits once and reports what's left", async () => {
    const r = { commodity_id: "c1", market_id: "m1", price_type: "wholesale", observed_at: day("2026-11-20") };
    const { svc, ingest, audit, queue } = setup([r, { ...r }, { ...r, market_id: "m2" }], 7);
    const res = await svc.reviewAll({ action: "approve", status: "flagged", before }, admin, {} as never);
    expect(res).toEqual({ reviewed: 3, remaining: 7 });
    expect(ingest.onApproved).toHaveBeenCalledTimes(2);
    expect(audit.record).toHaveBeenCalledTimes(1);
    expect(audit.record.mock.calls[0]![0]).toMatchObject({ action: "price.review.approve_all", data: { reviewed: 3 } });
    expect(queue.refreshAggregates).not.toHaveBeenCalled(); // recent: the automatic refresh covers it
  });
  it("asks for the approved prices' countries to be retrained soon (once each)", async () => {
    const r = { commodity_id: "c1", market_id: "m1", price_type: "wholesale", observed_at: day("2026-11-20"), country_iso2: "GH" };
    const { svc, sql } = setup([r, { ...r }, { ...r, country_iso2: "NG" }]);
    await svc.reviewAll({ action: "approve", status: "flagged", before }, admin, {} as never);
    const asks = sql.exec.mock.calls.filter((c) => c[0].includes("forecast_retrain_requests")).map((c) => c[1][0]);
    expect(asks).toEqual(["GH", "NG"]);
  });
  it("refreshes the charts' aggregates when it approves old history", async () => {
    const { svc, queue } = setup([{ commodity_id: "c1", market_id: "m1", price_type: "retail", observed_at: day("2026-05-04") }]);
    await svc.reviewAll({ action: "approve", status: "pending", before }, admin, {} as never);
    expect(queue.refreshAggregates).toHaveBeenCalledWith({ from: "2026-05-04T00:00:00.000Z", to: "2026-05-05T00:00:00.000Z" });
  });
  it("does nothing (and audits nothing) when the queue is already empty", async () => {
    const { svc, audit } = setup([]);
    await expect(svc.reviewAll({ action: "approve", status: "pending", before }, admin, {} as never)).resolves.toEqual({ reviewed: 0, remaining: 0 });
    expect(audit.record).not.toHaveBeenCalled();
  });
});

describe("reject all in the review queue", () => {
  it("needs a reason, like rejecting a single price", async () => {
    const { svc, sql } = setup([]);
    await expect(svc.reviewAll({ action: "reject", status: "flagged", before }, admin, {} as never)).rejects.toMatchObject({ code: "reason_required" });
    await expect(svc.reviewAll({ action: "reject", status: "flagged", before, reason: "   " }, admin, {} as never)).rejects.toMatchObject({ code: "reason_required" });
    expect(sql.many).not.toHaveBeenCalled();
  });
  it("rejects with the reason, audits once, and never triggers alerts or chart refreshes", async () => {
    const old = { commodity_id: "c1", market_id: "m1", price_type: "retail", observed_at: day("2026-05-04") };
    const { svc, sql, ingest, audit, queue } = setup([old, { ...old, market_id: "m2" }], 0);
    const res = await svc.reviewAll({ action: "reject", status: "flagged", before, reason: " Test upload " }, admin, {} as never);
    expect(res).toEqual({ reviewed: 2, remaining: 0 });
    expect(params(sql)[1].slice(5)).toEqual(["rejected", "Test upload"]);
    expect(ingest.onApproved).not.toHaveBeenCalled();
    expect(queue.refreshAggregates).not.toHaveBeenCalled();
    expect(sql.exec).not.toHaveBeenCalled(); // rejecting adds no history: no retrain
    expect(audit.record).toHaveBeenCalledTimes(1);
    expect(audit.record.mock.calls[0]![0]).toMatchObject({ action: "price.review.reject_all", data: { reviewed: 2, reason: "Test upload" } });
  });
});
