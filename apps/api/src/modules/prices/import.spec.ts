import "reflect-metadata";
import { describe, expect, it, vi } from "vitest";
import { IMPORT_QUEUE, PriceIngestService } from "./ingest.service";

const CSV = Buffer.from("observed_at,market_code,commodity_code,price_type,amount,currency,unit\n2026-11-01,kumasi-central,maize,wholesale,4.20,GHS,kg\n2026-11-01,nowhere,maize,wholesale,4.20,GHS,kg\n");
const admin = { id: "a1", role: "admin", country: "GH" } as never;

function setup(batch: Record<string, unknown> = {}) {
  const row = { id: "b1", uploaded_by: "a1", country_iso2: "GH", source_id: null, dry_run: true, object_key: "imports/b1.csv", status: "queued", role: "admin",
    total_rows: 2, processed_rows: 0, accepted: 0, flagged: 0, rejected: 0, errors: [], failure: null, created_at: new Date(), finished_at: null, ...batch };
  const sql = {
    one: vi.fn(async (q: string) => q.startsWith("INSERT INTO price_import_batches") ? { id: "b1" } : q.includes("FROM fx_rates f") ? { currency: "GHS", has: batch.fxLoaded ?? true } : row),
    many: vi.fn(async (q: string) => q.includes("FROM markets") ? [{ code: "kumasi-central", id: "m1" }] : q.includes("FROM commodities") ? [{ code: "maize", id: "c1" }] : []),
    exec: vi.fn(), tx: vi.fn(async (): Promise<unknown> => { throw new Error("rollback"); }),
  };
  const queue = { raw: vi.fn(), refreshAggregates: vi.fn() };
  const storage = { put: vi.fn(), get: vi.fn().mockResolvedValue(CSV), remove: vi.fn().mockResolvedValue(undefined), cfg: { s3: { reportsBucket: "private" } } };
  const audit = { record: vi.fn() };
  const svc = new PriceIngestService(sql as never, {} as never, queue as never, audit as never, storage as never);
  return { svc, sql, queue, storage };
}

describe("CSV imports run in the background", () => {
  it("checks the file, stores it privately and queues it, answering straight away", async () => {
    const { svc, queue, storage } = setup();
    const r = await svc.importCsv(CSV, "prices.csv", "GH", undefined, true, admin, {} as never);
    expect(storage.put.mock.calls[0]!.slice(0, 2)).toEqual(["private", "imports/b1.csv"]);
    expect(queue.raw.mock.calls[0]!.slice(0, 3)).toEqual([IMPORT_QUEUE, "csv", { batchId: "b1" }]);
    expect(r).toMatchObject({ batchId: "b1", status: "queued", totalRows: 2 });
  });
  it("reports a bad header immediately, without queuing", async () => {
    const { svc, queue } = setup();
    await expect(svc.importCsv(Buffer.from("date,price\n1,2\n"), "x.csv", "GH", undefined, true, admin, {} as never)).rejects.toMatchObject({ code: "csv_columns_missing" });
    expect(queue.raw).not.toHaveBeenCalled();
  });
  it("processes rows, records rejections and finishes the batch", async () => {
    const { svc, sql } = setup();
    // Dry-run rows go through ingest inside a transaction that's rolled back; here the transaction just succeeds.
    sql.tx.mockImplementation(async () => undefined);
    await svc.runImport("b1");
    const updates = sql.exec.mock.calls.map((c) => String(c[0]));
    expect(updates[0]).toContain("status = 'processing'");
    const saved = sql.exec.mock.calls.find((c) => String(c[0]).includes("processed_rows = $2"))!;
    expect(saved[1]![1]).toBe(2);
    expect(saved[1]![2]).toBe(1); // accepted
    expect(JSON.parse(String(saved[1]![5]))).toEqual([{ row: 3, field: "market_code", message: "Unknown market 'nowhere'" }]);
    expect(updates.some((u) => u.includes("status = 'done'"))).toBe(true);
  });
  it("marks the batch failed when the stored file can't be read", async () => {
    const { svc, sql, storage } = setup();
    storage.get.mockRejectedValue(new Error("gone"));
    await expect(svc.runImport("b1")).rejects.toThrow("gone");
    expect(sql.exec.mock.calls.some((c) => String(c[0]).includes("status = 'failed'"))).toBe(true);
  });
  it("only the uploader and admins can see an import", async () => {
    const { svc } = setup({ uploaded_by: "someone-else", country_iso2: "NG" });
    await expect(svc.batch({ id: "o1", role: "org_admin", country: "GH" } as never, "b1")).rejects.toMatchObject({ code: "import_not_found" });
    await expect(svc.batch(admin, "b1")).resolves.toMatchObject({ batchId: "b1" });
  });
  it("stops with one clear message when no exchange rate has ever been loaded", async () => {
    const { svc, sql } = setup({ fxLoaded: false });
    await expect(svc.runImport("b1")).rejects.toMatchObject({ code: "fx_missing" });
    const failed = sql.exec.mock.calls.find((c) => String(c[0]).includes("status = 'failed'"))!;
    expect(String(failed[1]![1])).toMatch(/No exchange rate for GHS has been loaded yet/);
  });
});
