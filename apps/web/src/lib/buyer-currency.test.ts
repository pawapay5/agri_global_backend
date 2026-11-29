import { describe, expect, it } from "vitest";
import { currencyForCountry, fxIsStale, indicative } from "./buyer-currency";

describe("buyer currency", () => {
  it("picks the buyer's currency from where they live, USD when we don't carry it", () => {
    expect(currencyForCountry("NL")).toBe("EUR");
    expect(currencyForCountry("SN")).toBe("XOF");
    expect(currencyForCountry("CN")).toBe("CNY");
    expect(currencyForCountry("GB")).toBe("GBP");
    expect(currencyForCountry("AR")).toBe("USD");
    expect(currencyForCountry(null)).toBe("USD");
  });
  it("converts at the indicative rate, and refuses to guess without one", () => {
    expect(indicative(53700, "0.0727")).toBeCloseTo(3903.99, 2);
    expect(indicative(100, null)).toBeNull();
    expect(indicative(100, "0")).toBeNull();
  });
  it("flags rates older than three days", () => {
    const now = Date.parse("2026-11-29T12:00:00Z");
    expect(fxIsStale("2026-11-28", now)).toBe(false);
    expect(fxIsStale("2026-11-20", now)).toBe(true);
  });
});
