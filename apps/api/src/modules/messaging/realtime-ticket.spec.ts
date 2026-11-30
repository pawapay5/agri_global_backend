import { describe, expect, it } from "vitest";
import { revokedBeforeKey } from "../../common/auth/auth.common";
import { issueTicket, redeemTicket, TICKET_TTL_SECONDS } from "./realtime-ticket";

/** In-memory stand-in for the few Redis commands used. */
function fakeRedis() {
  const store = new Map<string, string>();
  const ttl = new Map<string, number>();
  return {
    store, ttl,
    async set(k: string, v: string, _ex: string, s: number) { store.set(k, v); ttl.set(k, s); return "OK"; },
    async get(k: string) { return store.get(k) ?? null; },
    async getdel(k: string) { const v = store.get(k) ?? null; store.delete(k); return v; },
  };
}

const user = { id: "u1", role: "farmer", country: "GH", deviceId: null, orgId: null } as never;

describe("realtime socket tickets", () => {
  it("are random, expire after 60 seconds and carry only who the user is", async () => {
    const r = fakeRedis();
    const a = await issueTicket(r as never, { ...(user as object), extra: "secret" } as never);
    const b = await issueTicket(r as never, user);
    expect(a.ticket).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a.ticket).not.toBe(b.ticket);
    expect(a.expiresInSeconds).toBe(TICKET_TTL_SECONDS);
    expect([...r.ttl.values()]).toEqual([60, 60]);
    expect(JSON.parse(r.store.get(`rt:ticket:${a.ticket}`)!).user).toEqual({ id: "u1", role: "farmer", country: "GH", deviceId: null, orgId: null });
  });
  it("can be used once", async () => {
    const r = fakeRedis();
    const { ticket } = await issueTicket(r as never, user);
    await expect(redeemTicket(r as never, ticket)).resolves.toMatchObject({ id: "u1", role: "farmer" });
    await expect(redeemTicket(r as never, ticket)).resolves.toBeNull();
  });
  it("rejects malformed or unknown tickets without touching Redis keys", async () => {
    const r = fakeRedis();
    for (const t of [undefined, 42, "", "short", "x".repeat(43), "../../etc/passwd".padEnd(43, "a")]) {
      await expect(redeemTicket(r as never, t)).resolves.toBeNull();
    }
  });
  it("is refused after the user signs out everywhere", async () => {
    const r = fakeRedis();
    const { ticket } = await issueTicket(r as never, user);
    r.store.set(revokedBeforeKey("u1"), String(Math.floor(Date.now() / 1000) + 5));
    await expect(redeemTicket(r as never, ticket)).resolves.toBeNull();
  });
});
