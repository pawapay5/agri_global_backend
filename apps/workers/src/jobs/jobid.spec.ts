import { describe, expect, it } from "vitest";
import { safeJobId } from "./alerts";

describe("alert job ids", () => {
  it("strip ':' from date-time buckets", () => {
    expect(safeJobId("eval_c1_m1_wholesale_2026-11-30T00:00:00.000Z")).toBe("eval_c1_m1_wholesale_2026-11-30T00_00_00.000Z");
  });
});
