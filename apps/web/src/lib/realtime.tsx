"use client";
import { useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { io, type Socket } from "socket.io-client";
import { api } from "@/lib/api/browser";

/**
 * Live messaging over the API's Socket.IO gateway (namespace /v1/realtime). The access token stays in its httpOnly
 * cookie: each connection attempt first asks the BFF for a one-time, 60-second ticket. Incoming events refresh the
 * matching TanStack queries, so screens update instantly; polling stays on as a slow fallback.
 */
interface Realtime {
  connected: boolean;
  /** Users typing in a conversation right now (ids). */
  typing: (conversationId: string) => string[];
  sendTyping: (conversationId: string) => void;
}

const Ctx = createContext<Realtime>({ connected: false, typing: () => [], sendTyping: () => undefined });
export const useRealtime = () => useContext(Ctx);

/** Socket URL from the API's public address, or null when it isn't configured (then the app just polls). */
export function realtimeUrl(raw: string | undefined = process.env.NEXT_PUBLIC_API_PUBLIC_URL): string | null {
  try {
    const u = new URL(raw ?? "");
    return u.protocol === "https:" || u.protocol === "http:" ? `${u.origin}/v1/realtime` : null;
  } catch {
    return null;
  }
}

const TYPING_SHOWN_MS = 5_000;
const PRESENCE_EVERY_MS = 60_000;

export function RealtimeProvider({ children, url = realtimeUrl() }: { children: ReactNode; url?: string | null }) {
  const qc = useQueryClient();
  const [connected, setConnected] = useState(false);
  const [typingMap, setTypingMap] = useState<Record<string, Record<string, number>>>({});
  const socketRef = useRef<Socket | null>(null);

  useEffect(() => {
    if (!url) return;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let backoff = 2_000;
    const s = io(url, {
      transports: ["websocket"],
      reconnectionDelayMax: 30_000,
      // Called on every (re)connection attempt: tickets are single-use.
      auth: (cb) => {
        api.POST("/v1/realtime/ticket").then(({ data }) => cb({ ticket: data?.ticket ?? "" }), () => cb({ ticket: "" }));
      },
    });
    socketRef.current = s;
    const refreshList = () => void qc.invalidateQueries({ queryKey: ["conversations"], exact: true });

    s.on("connect", () => { setConnected(true); backoff = 2_000; });
    s.on("disconnect", (reason) => {
      setConnected(false);
      // The server closes the socket when its ticket session ends (or refuses a bad ticket); Socket.IO doesn't retry
      // those by itself, so reconnect with a fresh ticket, backing off if it keeps failing.
      if (reason === "io server disconnect") {
        retry = setTimeout(() => s.connect(), backoff);
        backoff = Math.min(backoff * 2, 60_000);
      }
    });
    s.on("message:new", (m: { conversationId?: string; senderId?: string }) => {
      if (m.conversationId) void qc.invalidateQueries({ queryKey: ["conversations", m.conversationId, "messages"] });
      if (m.conversationId && m.senderId) {
        setTypingMap((t) => { const c = { ...(t[m.conversationId!] ?? {}) }; delete c[m.senderId!]; return { ...t, [m.conversationId!]: c }; });
      }
      refreshList();
    });
    for (const ev of ["message:read", "message:delivered", "presence", "conversation:new"]) s.on(ev, refreshList);
    s.on("typing", (e: { conversationId: string; userId: string; typing: boolean }) => {
      setTypingMap((t) => {
        const c = { ...(t[e.conversationId] ?? {}) };
        if (e.typing) c[e.userId] = Date.now() + TYPING_SHOWN_MS; else delete c[e.userId];
        return { ...t, [e.conversationId]: c };
      });
    });
    const presence = setInterval(() => { if (s.connected) s.emit("ping:presence"); }, PRESENCE_EVERY_MS);
    // Drop "typing…" that the other side never cleared.
    const sweep = setInterval(() => setTypingMap((t) => {
      const now = Date.now();
      let changed = false;
      const next: typeof t = {};
      for (const [cid, users] of Object.entries(t)) {
        const kept = Object.entries(users).filter(([, until]) => until > now);
        if (kept.length !== Object.keys(users).length) changed = true;
        next[cid] = Object.fromEntries(kept);
      }
      return changed ? next : t;
    }), 1_000);

    return () => {
      clearInterval(presence); clearInterval(sweep); if (retry) clearTimeout(retry);
      s.removeAllListeners(); s.disconnect(); socketRef.current = null; setConnected(false);
    };
  }, [url, qc]);

  const typing = useCallback((cid: string) => Object.entries(typingMap[cid] ?? {}).filter(([, until]) => until > Date.now()).map(([u]) => u), [typingMap]);
  const sendTyping = useCallback((cid: string) => { socketRef.current?.emit("typing", { conversationId: cid, typing: true }); }, []);
  const value = useMemo(() => ({ connected, typing, sendTyping }), [connected, typing, sendTyping]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
