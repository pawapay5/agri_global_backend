import { describe, expect, it, vi } from "vitest";
import { MoneyService } from "./money.service";

function svc(before: unknown, after: unknown) {
  const one = vi.fn(async (q: string) => (q.includes("rate_date <=") ? before : after));
  return new MoneyService({ one, many: vi.fn() } as never);
}

describe("exchange rate for historical prices", () => {
  it("uses the rate on or before the date when there is one", async () => {
    expect(await svc({ id: "r1", rate: "0.08" }, { id: "r2", rate: "0.09" }).rateNearest("GHS", "USD", new Date("2026-11-20"))).toEqual({ id: "r1", rate: "0.08", approximate: false });
  });
  it("falls back to the earliest later rate, marked approximate, for dates before FX history starts", async () => {
    expect(await svc(null, { id: "r2", rate: "0.09" }).rateNearest("GHS", "USD", new Date("2026-05-04"))).toEqual({ id: "r2", rate: "0.09", approximate: true });
  });
  it("returns null when there's no rate at all", async () => {
    expect(await svc(null, null).rateNearest("GHS", "USD", new Date("2026-05-04"))).toBeNull();
  });
});
