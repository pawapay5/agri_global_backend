import "reflect-metadata";
import { describe, expect, it, vi } from "vitest";
import { AssistantService } from "./assistant.service";

/** In-memory Redis for the commands the public assistant uses. */
function fakeRedis() {
  const kv = new Map<string, string | Buffer>();
  const num = (k: string) => Number(kv.get(k) ?? 0);
  return {
    kv,
    async get(k: string) { const v = kv.get(k); return v == null ? null : String(v); },
    async getBuffer(k: string) { const v = kv.get(k); return v == null ? null : Buffer.isBuffer(v) ? v : Buffer.from(v); },
    async set(k: string, v: string | Buffer) { kv.set(k, v); return "OK"; },
    async incr(k: string) { kv.set(k, String(num(k) + 1)); return num(k); },
    async decr(k: string) { kv.set(k, String(num(k) - 1)); return num(k); },
    async expire() { return 1; },
  };
}

function setup(limits: { perVisitor?: number; cap?: number } = {}) {
  const redis = fakeRedis();
  const sql = { one: vi.fn(async () => ({ iso2: "GH" })), many: vi.fn(), exec: vi.fn() };
  const khaya = { enabled: true, translate: vi.fn(async (t: string) => t), transcribe: vi.fn(), synthesize: vi.fn(async () => ({ audio: Buffer.from("RIFF"), contentType: "audio/wav" })) };
  const cfg = { otpPepper: "pepper", assistant: { anthropicApiKey: "sk-ant-test", model: "m", dailyLimitPerUser: 20, publicDailyPerVisitor: limits.perVisitor ?? 5, publicDailyCap: limits.cap ?? 300 } };
  const svc = new AssistantService(cfg as never, sql as never, redis as never, khaya as never, {} as never, {} as never, {} as never, {} as never, {} as never);
  const answer = vi.spyOn(svc as never as { answer: (...a: unknown[]) => unknown }, "answer").mockResolvedValue({ answerEn: "Maize is GHS 4.20 per kg in Techiman.", usage: { input: 1, output: 1 } });
  return { svc, redis, sql, khaya, answer };
}

describe("Ask AI on public pages (no account)", () => {
  it("answers a visitor and says how many questions they have left today", async () => {
    const { svc, answer } = setup();
    const r = await svc.askPublic("41.66.1.1", { language: "eng", text: "Price of maize in Techiman?", country: "GH" });
    expect(r).toMatchObject({ answer: "Maize is GHS 4.20 per kg in Techiman.", translated: false, hasVoice: false, remainingToday: 4 });
    // Data lookups run as a guest in the page's country.
    expect(answer.mock.calls[0]![0]).toMatchObject({ user: null, country: "GH" });
  });

  it("stops a visitor at their daily limit, with a way forward", async () => {
    const { svc } = setup({ perVisitor: 2 });
    await svc.askPublic("41.66.1.1", { language: "eng", text: "q1" });
    await svc.askPublic("41.66.1.1", { language: "eng", text: "q2" });
    await expect(svc.askPublic("41.66.1.1", { language: "eng", text: "q3" })).rejects.toMatchObject({ code: "assistant_public_limit", status: 429 });
    // Another visitor isn't affected.
    await expect(svc.askPublic("102.176.9.9", { language: "eng", text: "q1" })).resolves.toMatchObject({ remainingToday: 1 });
  });

  it("stops all visitors once the site-wide daily cap is reached (bounds the bill)", async () => {
    const { svc } = setup({ cap: 2 });
    await svc.askPublic("1.1.1.1", { language: "eng", text: "q" });
    await svc.askPublic("2.2.2.2", { language: "eng", text: "q" });
    await expect(svc.askPublic("3.3.3.3", { language: "eng", text: "q" })).rejects.toMatchObject({ code: "assistant_public_busy" });
  });

  it("doesn't count a question that failed", async () => {
    const { svc, answer } = setup({ perVisitor: 1 });
    answer.mockRejectedValueOnce(new Error("claude down"));
    await expect(svc.askPublic("41.66.1.1", { language: "eng", text: "q" })).rejects.toThrow("claude down");
    await expect(svc.askPublic("41.66.1.1", { language: "eng", text: "q" })).resolves.toMatchObject({ remainingToday: 0 });
  });

  it("follow-ups keep context, but nobody can continue someone else's conversation", async () => {
    const { svc, answer } = setup();
    const first = await svc.askPublic("41.66.1.1", { language: "eng", text: "Price of maize in Techiman?" });
    await svc.askPublic("41.66.1.1", { language: "eng", text: "And in Kumasi?", conversationId: first.conversationId });
    expect((answer.mock.calls[1]![3] as unknown[]).length).toBe(1); // the earlier turn is sent along
    const other = await svc.askPublic("102.176.9.9", { language: "eng", text: "And in Kumasi?", conversationId: first.conversationId });
    expect(other.conversationId).not.toBe(first.conversationId);
    expect((answer.mock.calls[2]![3] as unknown[]).length).toBe(0);
  });

  it("stores nothing in the database", async () => {
    const { svc, sql } = setup();
    await svc.askPublic("41.66.1.1", { language: "eng", text: "q" });
    expect(sql.exec).not.toHaveBeenCalled();
    expect(sql.one.mock.calls.every((c) => String((c as unknown[])[0]).startsWith("SELECT"))).toBe(true);
  });

  it("reads an answer aloud in a local language, once, then from the hour-long cache", async () => {
    const { svc, khaya } = setup();
    const r = await svc.askPublic("41.66.1.1", { language: "twi", text: "Aburow boɔ yɛ sɛn?" });
    expect(r.hasVoice).toBe(true);
    await svc.publicAudio(r.id);
    await svc.publicAudio(r.id);
    expect(khaya.synthesize).toHaveBeenCalledTimes(1);
    await expect(svc.publicAudio("00000000-0000-4000-8000-000000000000")).rejects.toMatchObject({ status: 404 });
  });

  it("status says whether it's on and how many questions are left", async () => {
    const { svc } = setup({ perVisitor: 5 });
    await svc.askPublic("41.66.1.1", { language: "eng", text: "q" });
    await expect(svc.publicStatus("41.66.1.1")).resolves.toMatchObject({ enabled: true, dailyLimit: 5, remainingToday: 4 });
  });
});
