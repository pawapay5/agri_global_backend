import { THEME_SCRIPT_HASH } from "@/lib/theme";

const PROVIDERS = {
  google: { script: ["https://accounts.google.com/gsi/client"], frame: ["https://accounts.google.com"], connect: ["https://accounts.google.com"] },
  apple: { script: ["https://appleid.cdn-apple.com"], frame: ["https://appleid.apple.com"], connect: [] },
  facebook: { script: ["https://connect.facebook.net"], frame: ["https://www.facebook.com", "https://web.facebook.com"], connect: ["https://graph.facebook.com", "https://www.facebook.com"] },
} as const;

// NEXT_PUBLIC_* are inlined at build, so each lookup must be a literal property access.
const CONFIGURED: Record<keyof typeof PROVIDERS, boolean> = {
  google: Boolean(process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID),
  apple: Boolean(process.env.NEXT_PUBLIC_APPLE_SERVICE_ID),
  facebook: Boolean(process.env.NEXT_PUBLIC_FACEBOOK_APP_ID),
};

function signInHosts(enabled: Record<keyof typeof PROVIDERS, boolean>) {
  const on = (Object.keys(PROVIDERS) as (keyof typeof PROVIDERS)[]).filter((k) => enabled[k]).map((k) => PROVIDERS[k]);
  return { script: on.flatMap((p) => p.script), frame: on.flatMap((p) => p.frame), connect: on.flatMap((p) => p.connect) };
}

/** The API's public origin over http(s) and ws(s): the live messaging socket connects there directly. */
export function realtimeConnect(raw: string | undefined): string[] {
  try {
    const u = new URL(raw ?? "");
    if (u.protocol !== "https:" && u.protocol !== "http:") return [];
    return [u.origin, `${u.protocol === "https:" ? "wss:" : "ws:"}//${u.host}`];
  } catch {
    return [];
  }
}

/** The storage origin that serves uploaded images, exactly as configured (http:// or https://), or nothing. */
export function imagesOrigin(raw: string | undefined): string[] {
  try {
    const u = new URL(raw ?? "");
    return u.protocol === "https:" || u.protocol === "http:" ? [u.origin] : [];
  } catch {
    return [];
  }
}

export function buildCsp({ nonce, dev = process.env.NODE_ENV !== "production", https = !dev, providers = CONFIGURED, apiPublicUrl = process.env.NEXT_PUBLIC_API_PUBLIC_URL, imagesUrl = process.env.IMAGES_ORIGIN }: {
  nonce?: string; dev?: boolean; https?: boolean; providers?: Record<keyof typeof PROVIDERS, boolean>; apiPublicUrl?: string; imagesUrl?: string;
} = {}): string {
  const SIGN_IN = signInHosts(providers);
  const extraConnect = [...realtimeConnect(apiPublicUrl), ...(process.env.CSP_CONNECT_SRC ?? "").split(/[\s,]+/).filter(Boolean)];
  const script = nonce
    ? [`'nonce-${nonce}'`, `'${THEME_SCRIPT_HASH}'`, "'strict-dynamic'", "'self'", ...SIGN_IN.script]
    : ["'self'", "'unsafe-inline'", ...SIGN_IN.script];
  if (dev) script.push("'unsafe-eval'"); // React dev tooling / Fast Refresh

  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    "script-src": script,
    // React and chart libraries set style attributes; style injection is far lower risk than script.
    "style-src": ["'self'", "'unsafe-inline'"],
    // Any https image, plus the storage origin exactly as configured (it may be http:// on a plain-http deployment).
    "img-src": ["'self'", "data:", "blob:", "https:", ...imagesOrigin(imagesUrl)],
    "font-src": ["'self'"],
    "connect-src": ["'self'", ...SIGN_IN.connect, "https://tiles.openfreemap.org", ...extraConnect, ...(dev ? ["ws:"] : [])],
    "worker-src": ["'self'", "blob:"], // MapLibre workers
    "frame-src": SIGN_IN.frame.length ? SIGN_IN.frame : ["'none'"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    "frame-ancestors": ["'none'"],
    "report-uri": ["/api/csp-report"],
  };
  const policy = Object.entries(directives).map(([k, v]) => `${k} ${v.join(" ")}`).join("; ");
  return https ? `${policy}; upgrade-insecure-requests` : policy;
}

export function newNonce(): string {
  return btoa(crypto.randomUUID());
}
