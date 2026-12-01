"use client";
import { Mic, MicOff, Square, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/primitives";
import type { AssistantLanguage } from "@/lib/api/assistant";
import { useFeedback } from "@/components/feedback/feedback";
import { canRecord, MAX_SECONDS, startRecording } from "@/lib/audio/wav";

/** The browser's speech recognition (Chrome, Edge, Safari; prefixed in some). Only the parts used here. */
interface Recognition {
  lang: string; interimResults: boolean; continuous: boolean; maxAlternatives: number;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void; stop(): void; abort(): void;
}
type RecognitionCtor = new () => Recognition;

function recognitionCtor(): RecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export type VoiceMode = "record" | "dictate" | "needs_https" | "no_dictation" | "no_recording";

/**
 * How a voice question can be asked here (exported for tests). Browsers only open the microphone on secure (https)
 * pages. Ghanaian languages are recorded and transcribed by Khaya; English uses the browser's own speech recognition.
 */
export function voiceMode(lang: AssistantLanguage, env: { secure: boolean; canRecord: boolean; canDictate: boolean }): VoiceMode {
  if (!env.secure) return "needs_https";
  if (lang === "eng") return env.canDictate ? "dictate" : "no_dictation";
  return env.canRecord ? "record" : "no_recording";
}

/**
 * The microphone button for the assistant (full page and the Ask AI widget). It's always shown: when voice can't work
 * here it says why instead of disappearing. English speech is written into the question box to check before sending.
 */
export function VoiceInput({ lang, disabled, onAudio, onText }: {
  lang: AssistantLanguage; disabled: boolean; onAudio: (wav: Blob) => void; onText: (text: string) => void;
}) {
  const t = useTranslations("asst");
  // A hint belongs to the language it was shown for: switching language clears it.
  const [hint, setHint] = useState<{ lang: AssistantLanguage; text: string } | null>(null);
  const note = hint?.lang === lang ? hint.text : null;
  const setNote = (text: string | null) => setHint(text ? { lang, text } : null);
  const mode = voiceMode(lang, {
    secure: typeof window !== "undefined" && window.isSecureContext,
    canRecord: canRecord(),
    canDictate: Boolean(recognitionCtor()),
  });

  const why = mode === "needs_https" ? t("voiceNeedsHttps") : mode === "no_dictation" ? t("voiceNoDictation") : mode === "no_recording" ? t("voiceNoRecording") : null;
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      {mode === "record" ? <VoiceButton disabled={disabled} onAudio={onAudio} />
        : mode === "dictate" ? <DictateButton disabled={disabled} onText={onText} onNote={setNote} />
        : (
          <Button type="button" variant="outline" aria-disabled="true" onClick={() => setNote(why)} className="opacity-60">
            <MicOff aria-hidden className="size-4" />{t("speak")}
          </Button>
        )}
      {note ? <span role="status" className="text-xs text-muted-fg">{note}</span> : null}
    </span>
  );
}

/** English: tap, speak, and the words appear in the question box as you talk; tap again (or pause) to finish. */
function DictateButton({ disabled, onText, onNote }: { disabled: boolean; onText: (text: string) => void; onNote: (n: string | null) => void }) {
  const t = useTranslations("asst");
  const rec = useRef<Recognition | null>(null);
  const [listening, setListening] = useState(false);
  useEffect(() => () => rec.current?.abort(), []);

  const start = (lang = "en-GH") => {
    const R = recognitionCtor();
    if (!R) return;
    const r = new R();
    r.lang = lang; // Ghanaian English first; falls back to en-US where the browser lacks it
    r.interimResults = true; r.continuous = false; r.maxAlternatives = 1;
    let final = "";
    let retried = false;
    r.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i]!;
        if (res.isFinal) final += res[0].transcript; else interim += res[0].transcript;
      }
      onText(`${final}${interim}`.trim());
    };
    r.onerror = (e) => {
      if (e.error === "language-not-supported" && lang !== "en-US") { retried = true; start("en-US"); return; }
      onNote(e.error === "not-allowed" || e.error === "service-not-allowed" ? t("micDenied") : e.error === "no-speech" ? t("noSpeechHeard") : t("micFailed"));
    };
    r.onend = () => {
      if (retried) return;
      setListening(false);
      rec.current = null;
      if (final.trim()) onNote(t("checkAndSend"));
    };
    rec.current = r;
    onNote(null);
    try { r.start(); setListening(true); } catch { onNote(t("micFailed")); }
  };

  if (listening) return (
    <Button type="button" variant="danger" onClick={() => rec.current?.stop()}>
      <Square aria-hidden className="size-4" />{t("stopListening")}<span role="status" className="sr-only">{t("listening")}</span>
    </Button>
  );
  return (
    <Button type="button" variant="outline" onClick={() => start()} disabled={disabled}>
      <Mic aria-hidden className="size-4" />{t("speak")}
    </Button>
  );
}

/** Tap to start, tap to stop. The recording is converted to WAV on the device before it's sent. */
export function VoiceButton({ onAudio, disabled }: { onAudio: (wav: Blob) => void; disabled: boolean }) {
  const t = useTranslations("asst");
  const fb = useFeedback();
  const rec = useRef<Awaited<ReturnType<typeof startRecording>> | null>(null);
  const [state, setState] = useState<"idle" | "recording" | "processing">("idle");
  const [secs, setSecs] = useState(0);
  useEffect(() => {
    if (state !== "recording") return;
    const id = window.setInterval(() => setSecs((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [state]);
  useEffect(() => () => rec.current?.cancel(), []);

  const stop = async () => {
    if (!rec.current) return;
    setState("processing");
    try { onAudio(await rec.current.stop()); } catch { fb.error(t("micFailed")); } finally { rec.current = null; setState("idle"); }
  };
  const start = async () => {
    try {
      rec.current = await startRecording(() => void stop());
      setSecs(0); setState("recording");
    } catch {
      fb.error(t("micDenied"));
    }
  };
  if (state === "recording") return (
    <span className="inline-flex items-center gap-2">
      <Button type="button" variant="danger" onClick={() => void stop()}><Square aria-hidden className="size-4" />{t("stopRecording", { s: secs, max: MAX_SECONDS })}</Button>
      <Button type="button" variant="ghost" onClick={() => { rec.current?.cancel(); rec.current = null; setState("idle"); }} aria-label={t("cancelRecording")}><X aria-hidden className="size-4" /></Button>
      <span role="status" className="sr-only">{t("recording")}</span>
    </span>
  );
  return (
    <Button type="button" variant="outline" onClick={() => void start()} disabled={disabled || state === "processing"}>
      <Mic aria-hidden className="size-4" />{state === "processing" ? t("preparing") : t("speak")}
    </Button>
  );
}
