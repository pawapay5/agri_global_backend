import { describe, expect, it } from "vitest";
import { KYC_UPLOAD } from "../../modules/marketplace/marketplace.module";
import { uploadProblem } from "./problem";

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
