// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
  const handlers: Record<string, (...a: unknown[]) => void> = {};
  const socket = {
    connected: false,
    on: vi.fn((ev: string, fn: (...a: unknown[]) => void) => { handlers[ev] = fn; }),
    emit: vi.fn(), connect: vi.fn(), disconnect: vi.fn(), removeAllListeners: vi.fn(),
  };
  return { handlers, socket, io: vi.fn<(url: string, opts: { auth: (cb: (d: object) => void) => void }) => typeof socket>(() => socket), post: vi.fn() };
});
vi.mock("socket.io-client", () => ({ io: h.io }));
vi.mock("@/lib/api/browser", () => ({ api: { POST: h.post } }));

const { RealtimeProvider, realtimeUrl, useRealtime } = await import("./realtime");
const { newId } = await import("./ids");
const { buildCsp, imagesOrigin, realtimeConnect } = await import("./security/csp");

afterEach(cleanup);
beforeEach(() => { vi.clearAllMocks(); for (const k of Object.keys(h.handlers)) delete h.handlers[k]; });

function Probe() {
  const r = useRealtime();
  return <p>{r.connected ? "live" : "offline"} | typing: {r.typing("c1").join(",")}</p>;
}
function mount(url: string | null = realtimeUrl("https://api.example.com")) {
  const qc = new QueryClient();
  const spy = vi.spyOn(qc, "invalidateQueries");
  render(<QueryClientProvider client={qc}><RealtimeProvider url={url}><Probe /></RealtimeProvider></QueryClientProvider>);
  return spy;
}

describe("message ids work without HTTPS", () => {
  it("falls back to getRandomValues when randomUUID is unavailable (plain-http pages)", () => {
    const orig = crypto.randomUUID;
    Object.defineProperty(crypto, "randomUUID", { value: undefined, configurable: true });
    try {
      const a = newId(), b = newId();
      expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      expect(a).not.toBe(b);
    } finally {
      Object.defineProperty(crypto, "randomUUID", { value: orig, configurable: true });
    }
  });
});

describe("realtime address and security policy", () => {
  it("connects to the API's public origin, or not at all", () => {
    expect(realtimeUrl("https://api.example.com/some/path")).toBe("https://api.example.com/v1/realtime");
    expect(realtimeUrl("")).toBeNull();
    expect(realtimeUrl("javascript:alert(1)")).toBeNull();
  });
  it("the CSP allows that origin over https and wss", () => {
    expect(realtimeConnect("https://api.example.com")).toEqual(["https://api.example.com", "wss://api.example.com"]);
    expect(realtimeConnect("http://api.local:3001")).toEqual(["http://api.local:3001", "ws://api.local:3001"]);
    const csp = buildCsp({ dev: false, apiPublicUrl: "https://api.example.com" });
    expect(csp).toMatch(/connect-src[^;]*https:\/\/api\.example\.com[^;]*wss:\/\/api\.example\.com/);
  });
});

describe("uploaded images", () => {
  it("the CSP allows the storage origin exactly as configured, even on plain http", () => {
    const storage = "http://storage-abc.84.46.246.78.sslip.io";
    expect(imagesOrigin(storage)).toEqual([storage]);
    expect(imagesOrigin("https://storage.example.com/agriprice-images")).toEqual(["https://storage.example.com"]);
    expect(imagesOrigin("")).toEqual([]);
    expect(imagesOrigin("javascript:alert(1)")).toEqual([]);
    const img = buildCsp({ dev: false, https: false, imagesUrl: storage }).split("; ").find((d) => d.startsWith("img-src"))!;
    expect(img.split(" ")).toContain(storage);
    expect(img.split(" ")).not.toContain("http:"); // only that origin, not every http site
  });
});

describe("RealtimeProvider", () => {
  it("does nothing when no API address is configured (the app keeps polling)", () => {
    mount(null);
    expect(h.io).not.toHaveBeenCalled();
    expect(screen.getByText(/offline/)).toBeTruthy();
  });
  it("authenticates each connection with a fresh one-time ticket, never the access token", async () => {
    h.post.mockResolvedValue({ data: { ticket: "T".repeat(43), expiresInSeconds: 60 } });
    mount();
    expect(h.io.mock.calls[0]![0]).toBe("https://api.example.com/v1/realtime");
    const cb = vi.fn();
    h.io.mock.calls[0]![1].auth(cb);
    await vi.waitFor(() => expect(cb).toHaveBeenCalledWith({ ticket: "T".repeat(43) }));
    expect(h.post).toHaveBeenCalledWith("/v1/realtime/ticket");
  });
  it("a new message refreshes that conversation and the list straight away", () => {
    const invalidate = mount();
    act(() => h.handlers.connect!());
    expect(screen.getByText(/live/)).toBeTruthy();
    act(() => h.handlers["message:new"]!({ conversationId: "c1", senderId: "u2" }));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["conversations", "c1", "messages"] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["conversations"], exact: true });
  });
  it("shows who is typing, and clears it when their message arrives", () => {
    mount();
    act(() => h.handlers.typing!({ conversationId: "c1", userId: "u2", typing: true }));
    expect(screen.getByText(/typing: u2/)).toBeTruthy();
    act(() => h.handlers["message:new"]!({ conversationId: "c1", senderId: "u2" }));
    expect(screen.getByText(/typing:$/)).toBeTruthy();
  });
  it("reconnects with a new ticket when the server ends the session", () => {
    vi.useFakeTimers();
    try {
      mount();
      act(() => h.handlers.disconnect!("io server disconnect"));
      expect(screen.getByText(/offline/)).toBeTruthy();
      act(() => { vi.advanceTimersByTime(2_000); });
      expect(h.socket.connect).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
