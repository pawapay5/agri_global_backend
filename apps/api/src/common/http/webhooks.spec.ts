import { describe, expect, it, vi } from "vitest";
import { claimWebhookEvent, WEBHOOK_RECLAIM_SECONDS } from "./webhooks";

describe("webhook claims", () => {
  it("claims a first delivery and lets a retry reclaim an event that failed or never finished", async () => {
    const exec = vi.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(0);
    expect(await claimWebhookEvent({ exec } as never, "paystack", "charge.success:1", "payments", "charge", {})).toBe(true);
    expect(await claimWebhookEvent({ exec } as never, "paystack", "charge.success:1", "payments", "charge", {})).toBe(false);
    const sql = String(exec.mock.calls[0]![0]);
    expect(sql).toContain("error IS NOT NULL");
    expect(sql).toContain("processed_at IS NULL");
    expect(exec.mock.calls[0]![1]![5]).toBe(WEBHOOK_RECLAIM_SECONDS);
  });
});
