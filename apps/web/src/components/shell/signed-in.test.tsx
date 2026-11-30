// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearTokenCookies, HINT_COOKIE, setTokenCookies } from "@/lib/auth/tokens";

vi.mock("@/i18n/navigation", () => ({ Link: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));
const { AccountButton, ForecastPrompt, readHint, SignedInLink } = await import("./signed-in");

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
const token = (role: string) => `${b64({ alg: "HS256" })}.${b64({ sub: "u1", role, cty: "GH", exp: 4102444800 })}.sig`;
const setCookie = (v: string | null) => {
  for (const c of document.cookie.split(";")) document.cookie = `${c.split("=")[0]!.trim()}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
  if (v !== null) document.cookie = `${HINT_COOKIE}=${v}; path=/`;
};

afterEach(() => { cleanup(); setCookie(null); });

describe("signed-in hint cookie", () => {
  it("is set with the role only (readable, no token) and cleared with the session", () => {
    const jar = new Map<string, { value: string; opts: Record<string, unknown> }>();
    const c = { set: (n: string, value: string, opts: Record<string, unknown>) => jar.set(n, { value, opts }), delete: (n: string) => jar.delete(n) };
    setTokenCookies(c, { accessToken: token("farmer"), accessTokenExpiresAt: "2030-01-01T00:00:00Z", refreshToken: "r", refreshTokenExpiresAt: "2030-02-01T00:00:00Z" });
    expect(jar.get(HINT_COOKIE)).toMatchObject({ value: "farmer", opts: { httpOnly: false } });
    expect(jar.get("ap_at")!.opts.httpOnly).toBe(true); // the tokens themselves stay unreadable
    clearTokenCookies(c);
    expect(jar.has(HINT_COOKIE)).toBe(false);
  });
  it("is read from the cookie string", () => {
    expect(readHint("a=1; ap_in=farmer; b=2")).toBe("farmer");
    expect(readHint("xap_in=farmer")).toBeNull();
    expect(readHint("ap_in=")).toBeNull();
    expect(readHint("")).toBeNull();
  });
});

describe("public pages after signing in", () => {
  it("the header shows Sign in when signed out", () => {
    render(<AccountButton signInLabel="Sign in" dashboardLabel="Dashboard" />);
    expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe("/login");
  });
  it("the header shows Dashboard when signed in (staff go to the admin console)", () => {
    setCookie("farmer");
    const { unmount } = render(<AccountButton signInLabel="Sign in" dashboardLabel="Dashboard" />);
    expect(screen.getByRole("link", { name: "Dashboard" }).getAttribute("href")).toBe("/app");
    unmount();
    setCookie("admin");
    render(<AccountButton signInLabel="Sign in" dashboardLabel="Dashboard" />);
    expect(screen.getByRole("link", { name: "Dashboard" }).getAttribute("href")).toBe("/admin");
  });
  it("the price page links straight to the forecast instead of asking to sign in", () => {
    const props = { commodityId: "c1", locale: "en", lockedText: "Forecasts are available to signed-in users.", signInLabel: "Sign in", openText: "See the forecast.", openLabel: "Open forecast" };
    const { unmount } = render(<ForecastPrompt {...props} />);
    expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe("/login?next=%2Fen%2Fapp%2Fforecast%2Fc1");
    unmount();
    setCookie("farmer");
    render(<ForecastPrompt {...props} />);
    expect(screen.queryByText(props.lockedText)).toBeNull();
    expect(screen.getByRole("link", { name: "Open forecast" }).getAttribute("href")).toBe("/app/forecast/c1");
  });
  it("a listing says Order now instead of Sign in to order", () => {
    setCookie("buyer");
    render(<SignedInLink signedIn={{ href: "/app/marketplace/l1", label: "Order now" }} signedOut={{ href: "/login", label: "Sign in to order" }} />);
    expect(screen.getByRole("link", { name: "Order now" }).getAttribute("href")).toBe("/app/marketplace/l1");
  });
});
