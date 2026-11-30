import "reflect-metadata";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { AuthService } from "./auth.service";
import { hashPassword } from "./credentials";

const PASSWORD = "Harvest-Season-2026!";
let hash: string;
beforeAll(async () => { hash = await hashPassword(PASSWORD); });

function setup(existing: Record<string, unknown> | null = null) {
  let row: Record<string, unknown> | null = existing ? { createdAt: new Date(), updatedAt: new Date(), ...existing } : null;
  const usersRepo = {
    create: vi.fn(async (v: Record<string, unknown>) => (row = { id: "u1", createdAt: new Date(), updatedAt: new Date(), lastLoginAt: null, emailVerifiedAt: null, totpEnabledAt: null, deletionScheduledAt: null, role: "farmer", ...v })),
    byEmail: vi.fn(async () => row),
    update: vi.fn(async (_id: string, patch: Record<string, unknown>) => (row = { ...row!, ...patch })),
  };
  const sessions = { upsertDevice: vi.fn(async () => "d1"), start: vi.fn(async () => ({ accessToken: "at", refreshToken: "rt" })) };
  const otp = { issue: vi.fn(async () => ({ code: "123456", expiresInSeconds: 600, resendAfterSeconds: 30 })), verify: vi.fn(async (_p: string, _c: string, dest: string) => dest) };
  const queue = { sendOtp: vi.fn() };
  const audit = { record: vi.fn() };
  const db = { insert: () => ({ values: () => ({ onConflictDoNothing: vi.fn() }) }) };
  const redis = { get: vi.fn(async () => null), incr: vi.fn(async () => 1), expire: vi.fn(), del: vi.fn() };
  const svc = new AuthService(usersRepo as never, sessions as never, otp as never, {} as never, {} as never, {} as never, queue as never, audit as never, db as never, redis as never, {} as never);
  return { svc, usersRepo, sessions, queue, otp, current: () => row };
}

const client = { ip: "1.2.3.4", userAgent: "test" } as never;

describe("an account can't sign in until its email is verified", () => {
  it("signing up sends a code and starts no session", async () => {
    const { svc, sessions, queue } = setup();
    const r = await svc.register({ email: "Ama@Example.com", password: PASSWORD, fullName: "Ama", country: "GH" } as never, client);
    expect(r).toEqual({ status: "verification_required", isNewUser: true });
    expect(r).not.toHaveProperty("tokens");
    expect(sessions.start).not.toHaveBeenCalled();
    expect(queue.sendOtp).toHaveBeenCalledWith(expect.objectContaining({ channel: "email", destination: "ama@example.com", purpose: "verify_email", code: "123456" }));
  });

  it("the right password on an unverified account gives no session and emails a fresh code", async () => {
    const { svc, sessions, queue } = setup({ id: "u1", email: "ama@example.com", passwordHash: hash, emailVerifiedAt: null, totpEnabledAt: null });
    const r = await svc.login({ email: "ama@example.com", password: PASSWORD } as never, client);
    expect(r).toEqual({ status: "verification_required" });
    expect(sessions.start).not.toHaveBeenCalled();
    expect(queue.sendOtp).toHaveBeenCalledWith(expect.objectContaining({ purpose: "verify_email", destination: "ama@example.com" }));
  });

  it("a wrong password is still just 'incorrect', and sends nothing (no hint the account exists)", async () => {
    const { svc, queue } = setup({ id: "u1", email: "ama@example.com", passwordHash: hash, emailVerifiedAt: null });
    await expect(svc.login({ email: "ama@example.com", password: "wrong-password-123" } as never, client)).rejects.toMatchObject({ code: "invalid_credentials" });
    expect(queue.sendOtp).not.toHaveBeenCalled();
  });

  it("a verified account signs in as before", async () => {
    const { svc, sessions } = setup({ id: "u1", email: "ama@example.com", passwordHash: hash, emailVerifiedAt: new Date(), totpEnabledAt: null, deletionScheduledAt: null });
    const r = await svc.login({ email: "ama@example.com", password: PASSWORD } as never, client);
    expect(r.status).toBe("authenticated");
    expect(sessions.start).toHaveBeenCalled();
  });

  it("the emailed code verifies the address and signs the new user in (to first-run setup)", async () => {
    const { svc, sessions, current } = setup({ id: "u1", email: "ama@example.com", passwordHash: hash, emailVerifiedAt: null, lastLoginAt: null, totpEnabledAt: null, deletionScheduledAt: null });
    const r = await svc.verifyOtp({ channel: "email", destination: "ama@example.com", purpose: "verify_email", code: "123456" } as never, client, null);
    expect(r).toMatchObject({ status: "authenticated", isNewUser: true });
    expect(current()!.emailVerifiedAt).toBeInstanceOf(Date);
    expect(sessions.start).toHaveBeenCalled();
  });

  it("a code for an address with no account is refused", async () => {
    const { svc } = setup(null);
    await expect(svc.verifyOtp({ channel: "email", destination: "nobody@example.com", purpose: "verify_email", code: "123456" } as never, client, null))
      .rejects.toMatchObject({ code: "otp_invalid" });
  });
});
