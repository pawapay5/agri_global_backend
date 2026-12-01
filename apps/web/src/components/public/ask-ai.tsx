"use client";
import { ExternalLink, Send, Sparkles, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { FeedbackProvider, useFeedback, useProblemMessage } from "@/components/feedback/feedback";
import { useSignedInRole } from "@/components/shell/signed-in";
import { Button } from "@/components/ui/primitives";
import { defaultLanguage, Exchange, LanguageSelect, VoiceButton } from "@/features/assistant";
import { Link } from "@/i18n/navigation";
import { api, ApiError, unwrap } from "@/lib/api/browser";
import { answerAudioUrl, type AssistantLanguage, type AssistantMessage } from "@/lib/api/assistant";
import { canRecord } from "@/lib/audio/wav";
import { cn } from "@/lib/utils";

const MAX_CHARS = 500;
const SEEN_KEY = "askai_seen";
const noSubscribe = () => () => undefined;
const readSeen = () => { try { return localStorage.getItem(SEEN_KEY) === "1"; } catch { return true; } };
const publicAudioUrl = (id: string) => `/api/v1/assistant/public/messages/${encodeURIComponent(id)}/audio`;

/** Country of the public page (/en/gh/prices/... → GH), so answers use that country's markets (exported for tests). */
export function pageCountry(pathname: string): string {
  const seg = pathname.split("/")[2] ?? "";
  return /^[a-z]{2}$/.test(seg) ? seg.toUpperCase() : "GH";
}

/** English and French readers start in English; the Ghanaian-language sites start in their own language. */
export function startLanguage(locale: string, options: AssistantLanguage[]): AssistantLanguage {
  const own = /^(en|fr)\b/.test(locale) ? "eng" : defaultLanguage(locale);
  return options.includes(own) ? own : options.includes("eng") ? "eng" : options[0] ?? "eng";
}

interface Status { enabled: boolean; languages: AssistantLanguage[]; remaining: number; limit: number; signedIn: boolean }

/**
 * The "Ask AI" button on every public page: fixed in the corner, opens a chat panel. Visitors use the public assistant
 * (a few free questions a day); signed-in users use their own allowance. Nothing loads until it's opened, so the static
 * pages stay fast. Answers come only from AgriPrice data, can be in Twi, Fante, Ewe, Ga, Dagbani or English, and can be
 * read aloud.
 */
export function AskAi() {
  return <FeedbackProvider><AskAiInner /></FeedbackProvider>;
}

function AskAiInner() {
  const t = useTranslations("askai");
  const role = useSignedInRole();
  const [open, setOpen] = useState(false);
  // The button glows until it's first opened (remembered on this device). Server render: no glow.
  const seenBefore = useSyncExternalStore(noSubscribe, readSeen, () => true);
  const [opened, setOpened] = useState(false);
  const seen = seenBefore || opened;
  const button = useRef<HTMLButtonElement>(null);

  const toggle = () => {
    setOpen((o) => !o);
    if (!seen) { setOpened(true); try { localStorage.setItem(SEEN_KEY, "1"); } catch { /* storage blocked */ } }
  };
  const close = useCallback(() => { setOpen(false); button.current?.focus(); }, []);

  return (
    <>
      {open ? <Panel signedIn={Boolean(role)} onClose={close} /> : null}
      <button ref={button} type="button" onClick={toggle} aria-expanded={open} aria-controls="askai-panel"
        className={cn(
          "fixed bottom-[calc(1rem+env(safe-area-inset-bottom))] end-4 z-50 inline-flex h-14 items-center gap-2 rounded-full px-5 font-semibold text-white",
          "bg-gradient-to-br from-brand to-leaf shadow-lg shadow-brand/30 ring-1 ring-white/20 transition-transform hover:scale-[1.03] active:scale-95",
          "focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-ring/50",
          !seen && !open && "askai-glow",
        )}>
        {open ? <X aria-hidden className="size-5" /> : <Sparkles aria-hidden className="size-5" />}
        <span>{open ? t("close") : t("button")}</span>
      </button>
    </>
  );
}

function Panel({ signedIn, onClose }: { signedIn: boolean; onClose: () => void }) {
  const t = useTranslations("askai");
  const ta = useTranslations("asst");
  const locale = useLocale();
  const fb = useFeedback();
  const problem = useProblemMessage();
  const country = pageCountry(usePathname());
  const titleId = useId();
  const [status, setStatus] = useState<Status | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [lang, setLang] = useState<AssistantLanguage>("eng");
  const [items, setItems] = useState<AssistantMessage[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [usePublic, setUsePublic] = useState(!signedIn);
  const input = useRef<HTMLTextAreaElement>(null);
  const end = useRef<HTMLDivElement>(null);

  // Status: signed-in users first (their own allowance); a stale session falls back to the visitor assistant.
  useEffect(() => {
    let live = true;
    const visitor = () => unwrap(api.GET("/v1/assistant/public/status")).then((s) => {
      if (!live) return;
      setUsePublic(true);
      const langs = s.languages.map((l) => l.code);
      setStatus({ enabled: s.enabled, languages: langs, remaining: s.remainingToday, limit: s.dailyLimit, signedIn: false });
      setLang(startLanguage(locale, langs));
    });
    const member = () => unwrap(api.GET("/v1/assistant/status")).then((s) => {
      if (!live) return;
      setUsePublic(false);
      const langs = s.languages.map((l) => l.code);
      setStatus({ enabled: s.enabled, languages: langs, remaining: Math.max(0, s.dailyLimit - s.usedToday), limit: s.dailyLimit, signedIn: true });
      setLang(startLanguage(locale, langs));
    });
    (signedIn ? member().catch((e) => (e instanceof ApiError && e.status === 401 ? visitor() : Promise.reject(e))) : visitor())
      .catch(() => { if (live) setLoadFailed(true); });
    return () => { live = false; };
  }, [signedIn, locale]);

  useEffect(() => { input.current?.focus(); }, [status]);
  useEffect(() => { end.current?.scrollIntoView({ block: "end", behavior: "smooth" }); }, [items.length, busy]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const send = async (q: { text: string } | { audio: Blob }) => {
    if (busy || !status) return;
    setBusy(true);
    try {
      const path = usePublic ? "/v1/assistant/public/messages" : "/v1/assistant/messages";
      let m: AssistantMessage & { remainingToday?: number };
      if ("audio" in q) {
        const fd = new FormData();
        fd.append("language", lang);
        if (conversationId) fd.append("conversationId", conversationId);
        if (usePublic) fd.append("country", country);
        fd.append("audio", q.audio, "question.wav");
        m = await unwrap(api.POST(path as "/v1/assistant/public/messages", { body: fd as never, bodySerializer: (b: unknown) => b as FormData }));
      } else {
        const body = { language: lang, text: q.text, ...(conversationId ? { conversationId } : {}), ...(usePublic ? { country } : {}) };
        m = await unwrap(api.POST(path as "/v1/assistant/public/messages", { body }));
      }
      setItems((list) => [...list, m]);
      setConversationId(m.conversationId);
      setStatus((s) => s && { ...s, remaining: m.remainingToday ?? Math.max(0, s.remaining - 1) });
      setText("");
    } catch (e) {
      fb.error(problem(e as never));
    } finally {
      setBusy(false);
    }
  };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = text.trim().slice(0, MAX_CHARS);
    if (q) void send({ text: q });
  };

  const options = status?.languages ?? [];
  const out = Boolean(status && status.remaining <= 0);
  const voiceOk = lang !== "eng" && canRecord();
  const suggestions = [t("s1"), t("s2"), t("s3")];

  return (
    <section id="askai-panel" role="dialog" aria-modal="false" aria-labelledby={titleId}
      className={cn(
        "askai-panel fixed inset-x-0 bottom-0 z-50 flex max-h-[85dvh] flex-col overflow-hidden rounded-t-3xl border border-border bg-card shadow-2xl",
        "sm:inset-x-auto sm:bottom-[calc(5.5rem+env(safe-area-inset-bottom))] sm:end-4 sm:max-h-[min(70vh,640px)] sm:w-[400px] sm:rounded-3xl",
      )}>
      <header className="relative flex items-start gap-3 bg-gradient-to-br from-brand to-leaf px-4 py-3.5 text-white">
        <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-white/15"><Sparkles className="size-5" /></span>
        <div className="min-w-0 flex-1">
          <h2 id={titleId} className="font-semibold leading-tight">{t("title")}</h2>
          <p className="text-xs text-white/85">{t("subtitle")}</p>
        </div>
        <button type="button" onClick={onClose} aria-label={t("close")} className="rounded-full p-1.5 hover:bg-white/15"><X aria-hidden className="size-5" /></button>
      </header>

      <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4" aria-live="polite">
        {loadFailed ? <p className="rounded-xl bg-down/10 p-3 text-sm">{t("loadFailed")}</p>
          : !status ? <p className="flex items-center gap-2 text-sm text-muted-fg"><span className="size-2 animate-pulse rounded-full bg-brand" />{t("loading")}</p>
          : !status.enabled ? <p className="rounded-xl bg-muted p-3 text-sm">{t("off")}</p>
          : !items.length ? (
            <div className="space-y-3">
              <p className="text-sm">{t("welcome")}</p>
              <ul className="flex flex-wrap gap-2" aria-label={t("tryAsking")}>
                {suggestions.map((s) => (
                  <li key={s}><button type="button" disabled={busy || out} onClick={() => void send({ text: s })}
                    className="rounded-full border border-border bg-background px-3 py-1.5 text-start text-sm hover:border-brand hover:text-brand disabled:opacity-50">{s}</button></li>
                ))}
              </ul>
            </div>
          ) : (
            <ol className="space-y-5" aria-label={ta("conversation")}>
              {items.map((m) => <li key={m.id}><Exchange m={m} audioUrl={usePublic ? publicAudioUrl : answerAudioUrl} /></li>)}
            </ol>
          )}
        {busy ? <p role="status" className="flex items-center gap-2 text-sm text-muted-fg"><span className="size-2 animate-pulse rounded-full bg-brand" />{ta("thinking")}</p> : null}
        <div ref={end} />
      </div>

      {status?.enabled ? (
        <form onSubmit={submit} className="space-y-2 border-t border-border bg-background/60 p-3">
          {options.length > 1 ? (
            <LanguageSelect id="askai-lang" label={ta("language")} value={lang} onChange={setLang} options={options} />
          ) : null}
          <div className="flex items-end gap-2">
            <label htmlFor="askai-q" className="sr-only">{ta("question")}</label>
            <textarea ref={input} id="askai-q" rows={1} maxLength={MAX_CHARS} value={text} onChange={(e) => setText(e.target.value)}
              placeholder={t("placeholder")} disabled={busy || out}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); } }}
              className="max-h-28 min-h-11 flex-1 resize-none rounded-2xl border border-border bg-background px-3 py-2.5 text-base" />
            <Button type="submit" className="h-11 rounded-2xl" disabled={busy || out || !text.trim()} aria-label={ta("send")}><Send aria-hidden className="size-4 rtl:-scale-x-100" /></Button>
          </div>
          {voiceOk ? <VoiceButton disabled={busy || out} onAudio={(audio) => void send({ audio })} /> : null}
          <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-fg">
            <span>{out ? t("noneLeft") : t("left", { n: status.remaining })}</span>
            {status.signedIn ? (
              <Link href="/app/assistant" className="inline-flex items-center gap-1 font-semibold text-brand hover:underline">{t("openFull")}<ExternalLink aria-hidden className="size-3" /></Link>
            ) : (
              <Link href="/signup" className="font-semibold text-brand hover:underline">{t("signUpForMore")}</Link>
            )}
          </p>
          <p className="text-[11px] leading-snug text-muted-fg">{t("disclaimer")}</p>
        </form>
      ) : null}
    </section>
  );
}
