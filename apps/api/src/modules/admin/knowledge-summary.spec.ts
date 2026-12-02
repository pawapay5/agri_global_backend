import "reflect-metadata";
import { describe, expect, it, vi } from "vitest";
import { AdminService, knowledgeSummaryOf } from "./admin.module";

describe("the agronomist's overview", () => {
  it("lists every reviewable table, with zeros where there is nothing yet", () => {
    const s = knowledgeSummaryOf("GH", [{ tbl: "crop_guides", published: "4", drafts: "2", awaiting: "3" }],
      [{ tbl: "fertiliser_rules", id: "f1", label: { en: "Maize" }, status: "draft", updated_at: new Date("2026-11-30T09:00:00Z"), version: 2 }]);
    expect(s.tables).toEqual([
      { table: "crop_guides", published: 4, drafts: 2, awaitingSignOff: 3 },
      { table: "pest_diseases", published: 0, drafts: 0, awaitingSignOff: 0 },
      { table: "fertiliser_rules", published: 0, drafts: 0, awaitingSignOff: 0 },
    ]);
    expect(s.awaiting).toEqual([{ table: "fertiliser_rules", id: "f1", label: { en: "Maize" }, status: "draft", updatedAt: "2026-11-30T09:00:00.000Z", version: 2 }]);
  });

  it("an agronomist only counts their own country; an admin counts every country", async () => {
    const sql = { many: vi.fn(async () => []) };
    const svc = Object.create(AdminService.prototype) as AdminService;
    Object.assign(svc, { sql });
    await expect(svc.knowledgeSummary({ id: "u1", role: "agronomist", country: "GH" } as never)).resolves.toMatchObject({ country: "GH", awaiting: [] });
    expect((sql.many.mock.calls as unknown as [string, unknown[]][]).every(([, args]) => args[0] === "GH")).toBe(true);
    sql.many.mockClear();
    await expect(svc.knowledgeSummary({ id: "u2", role: "admin", country: "GH" } as never)).resolves.toMatchObject({ country: null });
    expect((sql.many.mock.calls as unknown as [string, unknown[]][]).every(([, args]) => args[0] === null)).toBe(true);
  });
});
