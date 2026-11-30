import "reflect-metadata";
import { describe, expect, it, vi } from "vitest";
import { publicView, TrackingService } from "./tracking.service";
import { statusBody } from "./orders.service";

const order = { id: "abcdef12-3456-4789-8abc-def012345678", status: "in_transit", created_at: new Date("2026-11-20T10:00:00Z"), trade_type: "export", incoterm: "CIF",
  destination_country: "NL", destination_port: "Rotterdam", seller_name: "Kofi Farms", seller_country: "GH" };

describe("shared tracking page", () => {
  it("shows progress, terms, goods and shipment, merged into one timeline in time order", () => {
    const v = publicView(order, [{ title: "Shea nuts", quantity: "5000", unit_code: "kg" }],
      { mode: "sea", carrier: "Maersk", tracking_number: "MSKU1234567", tracking_url: "https://maersk.example/t", departed_at: new Date("2026-12-01"), eta: new Date("2026-12-20") },
      [{ to_status: "paid_in_escrow", created_at: new Date("2026-11-20T10:05:00Z") }, { to_status: "in_transit", created_at: new Date("2026-12-01T09:00:00Z") }],
      [{ kind: "shipment", body: { carrier: "Maersk", trackingNumber: "MSKU1234567", eta: "2026-12-20", note: "Call me on +233 20 000 0000" }, created_at: new Date("2026-12-01T08:00:00Z") },
       { kind: "document", body: { kind: "bill_of_lading", fileName: "BL-Pieter-de-Vries.pdf" }, created_at: new Date("2026-12-01T08:30:00Z") }]);
    expect(v.reference).toBe("ABCDEF12");
    expect(v.timeline.map((t) => t.kind)).toEqual(["status", "shipment", "document", "status"]);
    expect(v.shipment).toMatchObject({ carrier: "Maersk", eta: "2026-12-20" });
    // Nothing private: no prices, notes, file names or contact details.
    const text = JSON.stringify(v);
    expect(text).not.toMatch(/\+233|BL-Pieter|price|total|note/i);
  });
  it("rejects malformed tokens without a database lookup", async () => {
    const sql = { one: vi.fn(), many: vi.fn() };
    const svc = new TrackingService(sql as never, { record: vi.fn() } as never);
    await expect(svc.view("../etc")).rejects.toMatchObject({ code: "tracking_not_found" });
    expect(sql.one).not.toHaveBeenCalled();
  });
  it("only the buyer, seller or an admin can share, and not before payment", async () => {
    const row = { id: "o1", buyer_id: "b1", seller_id: "s1", status: "pending_payment", tracking_token: null };
    const sql = { one: vi.fn().mockResolvedValue(row), exec: vi.fn() };
    const svc = new TrackingService(sql as never, { record: vi.fn() } as never);
    await expect(svc.create({ id: "x", role: "farmer" } as never, "o1")).rejects.toMatchObject({ code: "order_not_found" });
    await expect(svc.create({ id: "b1", role: "consumer" } as never, "o1")).rejects.toMatchObject({ code: "order_state" });
    row.status = "accepted";
    const r = await svc.create({ id: "b1", role: "consumer" } as never, "o1");
    expect(r.path).toMatch(/^\/track\/[A-Za-z0-9_-]{24}$/);
  });
});

describe("order status emails", () => {
  it("tell the buyer what to do next", () => {
    expect(statusBody("delivered", true)).toMatch(/confirm delivery/);
    expect(statusBody("in_transit", true)).toMatch(/tracking number/);
    expect(statusBody("paid_in_escrow", false)).toMatch(/Accept the order/);
  });
});
