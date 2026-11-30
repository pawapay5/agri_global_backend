import "reflect-metadata";
import { Controller, HttpCode, Post, UploadedFiles, UseInterceptors } from "@nestjs/common";
import { FileFieldsInterceptor } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { KYC_UPLOAD } from "./marketplace.module";

const FIELDS = [{ name: "idPhoto", maxCount: 1 }, { name: "selfie", maxCount: 1 }];

@Controller()
class Probe {
  @Post("new") @HttpCode(200) @UseInterceptors(FileFieldsInterceptor(FIELDS, KYC_UPLOAD))
  ok(@UploadedFiles() f: Record<string, unknown[]>) { return { received: Object.keys(f ?? {}).sort() }; }

  // The setting the KYC route used before the fix: one file per request.
  @Post("old") @HttpCode(200) @UseInterceptors(FileFieldsInterceptor(FIELDS, { limits: { fileSize: 10 * 1024 * 1024, files: 1 } }))
  old(@UploadedFiles() f: Record<string, unknown[]>) { return { received: Object.keys(f ?? {}).sort() }; }
}

describe("seller ID check upload (real multipart request)", () => {
  let app: INestApplication;
  let base = "";
  beforeAll(async () => {
    const mod = await Test.createTestingModule({ controllers: [Probe] }).compile();
    app = mod.createNestApplication();
    await app.listen(0);
    base = await app.getUrl();
  });
  afterAll(async () => { await app?.close(); });

  const send = (path: string) => {
    const fd = new FormData();
    fd.append("idType", "national_id");
    fd.append("idNumber", "GHA-000000000-0");
    fd.append("idPhoto", new Blob([Buffer.from([0xff, 0xd8, 0xff, 0xe0])], { type: "image/jpeg" }), "id.jpg");
    fd.append("selfie", new Blob([Buffer.from([0xff, 0xd8, 0xff, 0xe0])], { type: "image/jpeg" }), "selfie.jpg");
    return fetch(`${base.replace("[::1]", "127.0.0.1")}/${path}`, { method: "POST", body: fd });
  };

  it("accepts the ID photo and the selfie together", async () => {
    const r = await send("new");
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ received: ["idPhoto", "selfie"] });
  });
  it("reproduces the old failure: a one-file limit rejects the second photo", async () => {
    const r = await send("old");
    expect(r.status).toBe(400);
    expect(JSON.stringify(await r.json())).toMatch(/Too many files/i);
  });
});
