import { describe, expect, it } from "vitest";
import { canAgree, exportRequestProblem, needsBuyerCheck, needsFreight, tradeOf, trustSummary } from "./trade.logic";

const listing = { export_terms: ["FOB", "CIF"], export_min_qty: "1000", export_port: "Tema", min_order_qty: "10", quantity: "20000" };
const line = (over: Partial<Parameters<typeof tradeOf>[0][number]> = {}) => ({ offerIncoterm: "FOB", offerDestination: "NL", offerDestinationPort: "Rotterdam", offerFreight: null, ...over });

describe("export trade", () => {
  it("only door-to-door terms need a freight quote", () => {
    expect(needsFreight("CIF")).toBe(true);
    expect(needsFreight("DAP")).toBe(true);
    expect(needsFreight("FOB")).toBe(false);
  });
  it("checks a quote request against what the listing offers", () => {
    expect(exportRequestProblem({ ...listing, export_terms: [] }, { incoterm: "FOB", quantity: "2000" })?.code).toBe("export_unavailable");
    expect(exportRequestProblem(listing, { incoterm: "DAP", quantity: "2000" })?.code).toBe("incoterm_unavailable");
    expect(exportRequestProblem(listing, { incoterm: "CIF", quantity: "2000" })?.code).toBe("destination_required");
    expect(exportRequestProblem(listing, { incoterm: "FOB", quantity: "500" })?.code).toBe("below_export_min");
    expect(exportRequestProblem(listing, { incoterm: "FOB", quantity: "30000" })?.code).toBe("quantity_invalid");
    expect(exportRequestProblem(listing, { incoterm: "CIF", destinationCountry: "DE", quantity: "2000" })).toBeNull();
  });
  it("can't agree a CIF/DAP deal until freight is quoted", () => {
    expect(canAgree({ incoterm: "CIF", freight: null })).toBe(false);
    expect(canAgree({ incoterm: "CIF", freight: "4200.00" })).toBe(true);
    expect(canAgree({ incoterm: "FOB", freight: null })).toBe(true);
    expect(canAgree({ incoterm: null, freight: null })).toBe(true);
  });
  it("makes one export order per seller with freight as the delivery fee, and refuses mixed carts", () => {
    expect(tradeOf([{ offerIncoterm: null, offerDestination: null, offerDestinationPort: null, offerFreight: null }])).toEqual({ type: "domestic" });
    expect(tradeOf([line({ incoterm: undefined } as never), line({ offerFreight: "100.5" })])).toMatchObject({ type: "export", incoterm: "FOB", destination: "NL", freight: "100.50" });
    expect(() => tradeOf([line(), { offerIncoterm: null, offerDestination: null, offerDestinationPort: null, offerFreight: null }])).toThrow(/separate/);
    expect(() => tradeOf([line(), line({ offerDestination: "DE" })])).toThrow(/separately/);
  });
  it("asks for a business check only at or above the threshold", () => {
    expect(needsBuyerCheck("49999.99", "50000")).toBe(false);
    expect(needsBuyerCheck("50000", "50000")).toBe(true);
    expect(needsBuyerCheck("999999", null)).toBe(false);
  });
  it("shows a dispute rate only with enough history", () => {
    const since = new Date("2025-03-01T00:00:00Z");
    expect(trustSummary({ completed: 2, exportCompleted: 0, disputed: 1, total: 3, since }).disputeRatePct).toBeNull();
    expect(trustSummary({ completed: 18, exportCompleted: 4, disputed: 1, total: 20, since })).toEqual({ completedOrders: 18, exportOrdersCompleted: 4, memberSince: "2025-03-01", disputeRatePct: 5 });
  });
});
