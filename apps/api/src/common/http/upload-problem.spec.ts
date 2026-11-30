import { describe, expect, it } from "vitest";
import { KYC_UPLOAD } from "../../modules/marketplace/marketplace.module";
import { dbInputProblem, uploadProblem } from "./problem";

describe("upload errors", () => {
  it("names the multipart layer's rejections instead of a bare http_400", () => {
    expect(uploadProblem("Too many files")?.code).toBe("upload_too_many_files");
    expect(uploadProblem("Unexpected field")?.code).toBe("upload_unexpected_field");
    expect(uploadProblem("File too large")?.code).toBe("file_too_large");
    expect(uploadProblem("Some other bad request")).toBeNull();
  });
  it("lets the seller ID check send both photos in one request", () => {
    expect(KYC_UPLOAD.limits.files).toBeGreaterThanOrEqual(2);
  });
});

describe("database input errors", () => {
  it("turns a foreign-key miss into a 422 that names the field", () => {
    expect(dbInputProblem({ code: "23503", detail: 'Key (currency)=(CED) is not present in table "currencies".', constraint: "listings_currency_fkey" }))
      .toEqual({ code: "invalid_reference", detail: "The currency you sent isn't one we know" });
  });
  it("leaves real server failures alone", () => {
    expect(dbInputProblem({ code: "57P01" })).toBeNull();
    expect(dbInputProblem(new Error("boom"))).toBeNull();
  });
});
