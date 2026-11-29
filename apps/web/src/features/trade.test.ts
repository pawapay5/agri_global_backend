import { describe, expect, it } from "vitest";
import { marketFor } from "@/app/[locale]/(auth)/signup/signup-form";
import { countryName, WORLD_COUNTRIES } from "@/lib/world-countries";
import { exportPayload, needsFreight } from "./trade";

const draft = { enabled: true, terms: ["FOB" as const], port: "Tema", documents: ["phytosanitary"], minQuantity: "1000" };

describe("export settings on a listing", () => {
  it("switches export off with null and checks what FOB/CIF need", () => {
    expect(exportPayload({ ...draft, enabled: false })).toEqual({ ok: true, value: null });
    expect(exportPayload({ ...draft, terms: [] })).toEqual({ ok: false, field: "terms" });
    expect(exportPayload({ ...draft, port: " " })).toEqual({ ok: false, field: "port" });
    expect(exportPayload({ ...draft, terms: ["EXW"], port: "" })).toMatchObject({ ok: true });
    expect(exportPayload({ ...draft, minQuantity: "lots" })).toEqual({ ok: false, field: "minQuantity" });
    expect(exportPayload(draft)).toEqual({ ok: true, value: { terms: ["FOB"], port: "Tema", documents: ["phytosanitary"], minQuantity: "1000" } });
  });
  it("only CIF and DAP need a freight quote", () => {
    expect(["EXW", "FCA", "FOB", "CIF", "DAP"].filter(needsFreight)).toEqual(["CIF", "DAP"]);
  });
});

describe("overseas sign-up", () => {
  it("uses the buyer's country as the market when it's covered, otherwise the first market", () => {
    expect(marketFor("GH", ["GH"])).toBe("GH");
    expect(marketFor("NL", ["GH"])).toBe("GH");
    expect(marketFor("NG", ["GH", "NG"])).toBe("NG");
  });
  it("names every country", () => {
    expect(WORLD_COUNTRIES.length).toBeGreaterThan(240);
    expect(new Set(WORLD_COUNTRIES).size).toBe(WORLD_COUNTRIES.length);
    expect(countryName("NL", "en")).toBe("Netherlands");
    expect(countryName("DE", "fr")).toBe("Allemagne");
  });
});
