import { describe, expect, it } from "vitest";
import { crossRates } from "./fx.module";

const legs = [{ code: "GHS", usdPer: "0.08", date: "2026-11-28" }, { code: "EUR", usdPer: "1.10", date: "2026-11-29" }, { code: "NGN", usdPer: "0.0006", date: "2026-11-20" }];

describe("cross rates through USD", () => {
  it("converts from the order currency to each other currency", () => {
    const r = crossRates("GHS", legs)!;
    expect(r.find((x) => x.currency === "USD")).toEqual({ currency: "USD", rate: "0.08", asOf: "2026-11-28" });
    expect(Number(r.find((x) => x.currency === "EUR")!.rate)).toBeCloseTo(0.08 / 1.1, 9);
    expect(r.some((x) => x.currency === "GHS")).toBe(false);
  });
  it("dates each rate by its older leg, so a stale leg shows as stale", () => {
    expect(crossRates("GHS", legs)!.find((x) => x.currency === "NGN")!.asOf).toBe("2026-11-20");
  });
  it("returns nothing for a base it has no rate for, rather than guessing", () => {
    expect(crossRates("JPY", legs)).toBeNull();
    expect(crossRates("USD", legs)!.find((x) => x.currency === "GHS")!.rate).toBe("12.5");
  });
});
