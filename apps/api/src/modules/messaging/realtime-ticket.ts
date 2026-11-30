import { randomBytes } from "node:crypto";
import type Redis from "ioredis";
import type { AuthUser } from "../../common/auth/auth.common";
import { revokedBeforeKey } from "../../common/auth/auth.common";

/**
 * One-time tickets for the realtime socket. The web app keeps the access token in an httpOnly cookie, so the browser
 * can't put it in the socket handshake; instead it asks (through the BFF) for a ticket that is valid for 60 seconds
 * and can be used once. The ticket carries only who the user is.
 */
export const TICKET_TTL_SECONDS = 60;
/** A ticket-authenticated socket is closed after this long; the client reconnects with a fresh ticket. */
export const TICKET_SESSION_MS = 15 * 60_000;

const key = (ticket: string) => `rt:ticket:${ticket}`;
const TICKET_RE = /^[A-Za-z0-9_-]{43}$/;

interface Stored { user: AuthUser; issuedAt: number }

export async function issueTicket(redis: Redis, u: AuthUser): Promise<{ ticket: string; expiresInSeconds: number }> {
  const ticket = randomBytes(32).toString("base64url");
  const user: AuthUser = { id: u.id, role: u.role, country: u.country, deviceId: u.deviceId, orgId: u.orgId };
  await redis.set(key(ticket), JSON.stringify({ user, issuedAt: Math.floor(Date.now() / 1000) } satisfies Stored), "EX", TICKET_TTL_SECONDS);
  return { ticket, expiresInSeconds: TICKET_TTL_SECONDS };
}

/** The ticket's user, or null if it is malformed, expired, already used, or the user signed out everywhere since. */
export async function redeemTicket(redis: Redis, ticket: unknown): Promise<AuthUser | null> {
  if (typeof ticket !== "string" || !TICKET_RE.test(ticket)) return null;
  const raw = await redis.getdel(key(ticket)); // single use
  if (!raw) return null;
  const { user, issuedAt } = JSON.parse(raw) as Stored;
  const revokedBefore = Number(await redis.get(revokedBeforeKey(user.id)));
  if (revokedBefore && issuedAt < revokedBefore) return null;
  return user;
}
