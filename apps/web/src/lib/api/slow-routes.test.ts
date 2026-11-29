import { describe, expect, it } from "vitest";
import { isSlow } from "./slow-routes";

describe("which API calls get the long timeout", () => {
  it("gives uploads, imports and the assistant the long timeout", () => {
    expect(isSlow("POST", ["admin", "prices", "import"])).toBe(true);
    expect(isSlow("POST", ["assistant", "messages"])).toBe(true);
    expect(isSlow("GET", ["assistant", "messages", "abc", "audio"])).toBe(true);
    expect(isSlow("POST", ["marketplace", "seller-profile", "kyc"])).toBe(true);
    expect(isSlow("POST", ["marketplace", "orders", "o1", "documents"])).toBe(true);
    expect(isSlow("GET", ["reports", "r1", "download"])).toBe(true);
  });
  it("keeps ordinary reads and writes on the normal timeout", () => {
    expect(isSlow("GET", ["assistant", "messages"])).toBe(false);
    expect(isSlow("GET", ["admin", "prices", "imports", "b1"])).toBe(false);
    expect(isSlow("POST", ["marketplace", "checkout"])).toBe(false);
    expect(isSlow("GET", ["prices", "latest"])).toBe(false);
  });
});
