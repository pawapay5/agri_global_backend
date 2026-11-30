import { Queue } from "bullmq";
import IORedis from "ioredis";
import { afterAll, describe, expect, it, vi } from "vitest";
import { QueueService, safeJobId } from "./queues";

describe("job ids", () => {
  it("replaces ':' and avoids integer-looking ids", () => {
    expect(safeJobId("dispatch_kyc:u1:1700000000")).toBe("dispatch_kyc_u1_1700000000");
    expect(safeJobId("12345")).toBe("j_12345");
    expect(safeJobId("import_b1")).toBe("import_b1");
  });

  // BullMQ checks job options before it talks to Redis, so a connection that never opens is enough to see its verdict.
  const conn = new IORedis({ lazyConnect: true, enableOfflineQueue: false, maxRetriesPerRequest: 0 });
  const q = new Queue("probe", { connection: conn });
  afterAll(async () => { await q.close().catch(() => undefined); conn.disconnect(); });
  const verdict = (jobId: string) => q.add("x", {}, { jobId }).then(() => "added", (e: Error) => e.message);

  it("reproduces the production error with a raw dedupe key", async () => {
    expect(await verdict("dispatch:kyc:u1:1700000000")).toMatch(/Custom Id cannot contain :/);
  });
  it("passes BullMQ's validation once made safe", async () => {
    expect(await verdict(safeJobId("dispatch:kyc:u1:1700000000"))).not.toMatch(/Custom Id/);
  });

  it("every notification is queued with a safe id", async () => {
    const add = vi.fn();
    const svc = new QueueService({ duplicate: () => ({}) } as never);
    (svc as unknown as { q: () => unknown }).q = () => ({ add });
    await svc.dispatch({ userId: "u1", category: "system", templateKey: "x", params: {}, dedupeKey: "order_status:o1:accepted:u1" });
    await svc.raw("commerce", "kyc-submit", {}, "kyc:u1");
    expect(add.mock.calls.map((c) => c[2].jobId)).toEqual(["dispatch_order_status_o1_accepted_u1", "kyc_u1"]);
  });
});
