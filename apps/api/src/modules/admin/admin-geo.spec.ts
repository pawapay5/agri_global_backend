import "reflect-metadata";
import { describe, expect, it, vi } from "vitest";
import { AdminService, geoPoint } from "./admin.module";

describe("map points in the admin editor", () => {
  it("are stored from lat/lng as a PostGIS point (longitude first)", () => {
    expect(geoPoint(7.5833, -1.9333)).toBe("SRID=4326;POINT(-1.9333 7.5833)");
    expect(geoPoint("5.6037", "-0.1870")).toBe("SRID=4326;POINT(-0.187 5.6037)");
  });
  it("both empty clears the point; anything half-filled or impossible is refused", () => {
    expect(geoPoint(null, null)).toBeNull();
    expect(geoPoint("", "")).toBeNull();
    for (const [la, lo] of [[7.5, null], [null, -1.9], [95, 0], [0, 200], ["abc", 1]]) {
      expect(() => geoPoint(la, lo)).toThrow(expect.objectContaining({ code: "location_invalid" }));
    }
  });

  it("a supplier saved with lat/lng gets its location; the editor reads lat/lng back", async () => {
    const sql = {
      many: vi.fn(async (q: string) => q.includes("information_schema") ? ["id", "country_iso2", "name", "categories", "location", "status", "version"].map((column_name) => ({ column_name })) : []),
      one: vi.fn(async () => ({ id: "s1" })),
    };
    const svc = new AdminService(sql as never, { record: vi.fn() } as never, {} as never, { del: vi.fn() } as never, {} as never, {} as never, {} as never);
    const admin = { id: "a1", role: "admin", country: "GH" } as never;
    await svc.create(admin, "input_suppliers", { name: "Techiman Agro Inputs", categories: ["seed"], status: "draft", lat: 7.5833, lng: -1.9333 });
    const [text, params] = sql.one.mock.calls[0] as unknown as [string, unknown[]];
    expect(text).toContain("location");
    expect(params).toContain("SRID=4326;POINT(-1.9333 7.5833)");

    await svc.list(admin, "input_suppliers", { limit: 20 } as never);
    expect(String((sql.many.mock.calls.at(-1) as unknown[])[0])).toContain("ST_Y(t.location::geometry) AS lat");
  });

  it("tables without a map point still refuse unknown columns like lat", async () => {
    const sql = { many: vi.fn(async () => [{ column_name: "id" }, { column_name: "name" }]), one: vi.fn() };
    const svc = new AdminService(sql as never, { record: vi.fn() } as never, {} as never, { del: vi.fn() } as never, {} as never, {} as never, {} as never);
    await expect(svc.create({ id: "a1", role: "admin", country: "GH" } as never, "commodity_categories", { name: { en: "x" }, lat: 1 })).rejects.toMatchObject({ code: "column_invalid" });
  });
});
