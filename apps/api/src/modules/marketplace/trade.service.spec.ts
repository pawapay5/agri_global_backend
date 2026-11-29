import "reflect-metadata";
import { describe, expect, it, vi } from "vitest";
import { safeFileName, sniffDocument, TradeService } from "./trade.service";

const order = { id: "o1", buyer_id: "b1", seller_id: "s1", status: "accepted", trade_type: "export" };
function setup(o: Record<string, unknown> | null = order, extra: Record<string, unknown> = {}) {
  const sql = { one: vi.fn(async (q: string) => q.includes("FROM orders") ? o : q.includes("INSERT INTO order_documents") ? { id: "d1" } : q.includes("UPDATE buyer_verifications") ? extra.updated ?? null : extra.one ?? null), many: vi.fn().mockResolvedValue([]), exec: vi.fn() };
  const storage = { put: vi.fn(), signedGetUrl: vi.fn().mockResolvedValue("https://s3.example/doc"), cfg: { s3: { reportsBucket: "private" } } };
  const queue = { dispatch: vi.fn() };
  const audit = { record: vi.fn() };
  return { svc: new TradeService(sql as never, storage as never, queue as never, audit as never), sql, storage, queue };
}
const seller = { id: "s1", role: "farmer" } as never, buyer = { id: "b1", role: "consumer" } as never, stranger = { id: "x", role: "trader" } as never;
const ship = { mode: "sea", carrier: "Maersk", trackingNumber: "MSKU1234567", eta: "2026-12-20", departedAt: "2026-12-01" };

describe("trade documents", () => {
  it("recognises PDFs and images by their bytes, not their name", () => {
    expect(sniffDocument(Buffer.from("%PDF-1.7 ..."))).toBe("application/pdf");
    expect(sniffDocument(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(sniffDocument(Buffer.from("<html>"))).toBeNull();
  });
  it("cleans file names", () => {
    expect(safeFileName("../../etc/passwd")).toBe("passwd");
    expect(safeFileName("invoice <final>.pdf")).toBe("invoice _final_.pdf");
  });
  it("stores uploads privately and tells the other party", async () => {
    const { svc, storage, queue } = setup({ ...order, status: "in_transit" });
    process.env.NODE_ENV = "test";
    await svc.upload(seller, "o1", "phytosanitary", { buffer: Buffer.from("%PDF-1.7"), size: 8, originalname: "phyto.pdf" } as never);
    expect(storage.put.mock.calls[0]![0]).toBe("private");
    expect(queue.dispatch.mock.calls[0]![0].userId).toBe("b1");
  });
  it("only the buyer, seller and admins see an order's documents", async () => {
    const { svc } = setup();
    await expect(svc.documentLink(stranger, "o1", "d1")).rejects.toMatchObject({ code: "order_not_found" });
  });
});

describe("shipment tracking", () => {
  it("lets the seller add tracking and tells the buyer", async () => {
    const { svc, queue, sql } = setup();
    await svc.shipment(seller, "o1", ship as never);
    expect(sql.exec.mock.calls[0]![1]).toEqual(expect.arrayContaining(["o1", "sea", "Maersk", "MSKU1234567"]));
    expect(String(queue.dispatch.mock.calls[0]![0].params.body)).toContain("MSKU1234567");
  });
  it("refuses buyers, unpaid orders and arrival before departure", async () => {
    await expect(setup().svc.shipment(buyer, "o1", ship as never)).rejects.toMatchObject({ code: "seller_only" });
    await expect(setup({ ...order, status: "pending_payment" }).svc.shipment(seller, "o1", ship as never)).rejects.toMatchObject({ code: "order_state" });
    await expect(setup().svc.shipment(seller, "o1", { ...ship, eta: "2026-11-01" } as never)).rejects.toMatchObject({ code: "eta_before_departure" });
  });
});

describe("buyer business check", () => {
  it("needs a reason to reject and tells the buyer", async () => {
    const { svc, queue } = setup(order, { updated: { user_id: "b1", company_name: "Rotterdam Foods BV" } });
    await expect(svc.decide({ id: "a", role: "admin" } as never, "b1", { decision: "reject", reason: " " })).rejects.toMatchObject({ code: "reason_required" });
    await svc.decide({ id: "a", role: "admin" } as never, "b1", { decision: "approve" });
    expect(String(queue.dispatch.mock.calls[0]![0].params.body)).toContain("Rotterdam Foods BV");
  });
  it("requires the registration certificate", async () => {
    await expect(setup().svc.submitVerification(buyer, { companyName: "X Ltd", registrationNumber: "123", companyCountry: "NL" }, {})).rejects.toMatchObject({ code: "registration_doc_required" });
  });
});
