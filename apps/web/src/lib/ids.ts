/**
 * A random UUID v4 that works on any page. `crypto.randomUUID()` exists only in secure contexts (HTTPS or
 * localhost), so on a plain-http deployment it throws and, for example, the Send button silently did nothing.
 * `crypto.getRandomValues` is available everywhere.
 */
export function newId(): string {
  const c = globalThis.crypto;
  if (typeof c?.randomUUID === "function") {
    try { return c.randomUUID(); } catch { /* insecure context: fall through */ }
  }
  const b = c.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40; // version 4
  b[8] = (b[8]! & 0x3f) | 0x80; // RFC 4122 variant
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
