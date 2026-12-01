// @vitest-environment happy-dom
import { act, cleanup, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FeedbackProvider } from "@/components/feedback/feedback";
import { renderWithIntl } from "@/test/render";
import { VoiceInput, voiceMode } from "./voice-input";

const env = (secure: boolean, canRecord: boolean, canDictate: boolean) => ({ secure, canRecord, canDictate });

describe("when voice questions can work", () => {
  it("never on plain http: browsers block the microphone there", () => {
    expect(voiceMode("eng", env(false, true, true))).toBe("needs_https");
    expect(voiceMode("twi", env(false, true, true))).toBe("needs_https");
  });
  it("English uses the browser's speech recognition; Ghanaian languages are recorded for Khaya", () => {
    expect(voiceMode("eng", env(true, true, true))).toBe("dictate");
    expect(voiceMode("eng", env(true, true, false))).toBe("no_dictation");
    expect(voiceMode("twi", env(true, true, false))).toBe("record");
    expect(voiceMode("ewe", env(true, false, true))).toBe("no_recording");
  });
});

/** A fake browser speech recogniser the test can drive. */
class FakeRecognition {
  static last: FakeRecognition | null = null;
  lang = ""; interimResults = false; continuous = false; maxAlternatives = 1;
  onresult: ((e: unknown) => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  started = false;
  constructor() { FakeRecognition.last = this; }
  start() { this.started = true; }
  stop() { this.onend?.(); }
  abort() {}
  say(text: string, isFinal: boolean) {
    this.onresult?.({ resultIndex: 0, results: [{ isFinal, 0: { transcript: text } }] });
  }
}

const setSecure = (v: boolean) => Object.defineProperty(window, "isSecureContext", { value: v, configurable: true });
const render = (onText = vi.fn(), lang: "eng" | "twi" = "eng") =>
  renderWithIntl(<FeedbackProvider><VoiceInput lang={lang} disabled={false} onAudio={vi.fn()} onText={onText} /></FeedbackProvider>);

afterEach(() => { cleanup(); delete (window as unknown as Record<string, unknown>).webkitSpeechRecognition; FakeRecognition.last = null; });
beforeEach(() => { setSecure(true); });

describe("the voice button", () => {
  it("is always shown, and on an http site explains why voice doesn't work", async () => {
    setSecure(false);
    render();
    await userEvent.click(screen.getByRole("button", { name: "Speak" }));
    expect(screen.getByRole("status").textContent).toBe("Voice needs a secure (https) connection. Type your question instead.");
  });

  it("in a browser without English speech recognition, says which browsers work", async () => {
    render();
    await userEvent.click(screen.getByRole("button", { name: "Speak" }));
    expect(screen.getByRole("status").textContent).toMatch(/Try Chrome or Edge/);
  });

  it("English: the words appear in the question box as you speak, then asks you to check and send", async () => {
    (window as unknown as Record<string, unknown>).webkitSpeechRecognition = FakeRecognition;
    const onText = vi.fn();
    render(onText);
    await userEvent.click(screen.getByRole("button", { name: "Speak" }));
    const r = FakeRecognition.last!;
    expect(r.started).toBe(true);
    expect(r.lang).toBe("en-GH"); // Ghanaian English first
    act(() => r.say("price of maize in", false));
    expect(onText).toHaveBeenLastCalledWith("price of maize in");
    act(() => r.say("price of maize in Techiman", true));
    expect(onText).toHaveBeenLastCalledWith("price of maize in Techiman");
    await userEvent.click(screen.getByRole("button", { name: /Stop/ }));
    expect(screen.getByText("Check your question, then tap Send.")).toBeTruthy();
  });

  it("falls back to standard English where Ghanaian English isn't available", async () => {
    (window as unknown as Record<string, unknown>).webkitSpeechRecognition = FakeRecognition;
    render();
    await userEvent.click(screen.getByRole("button", { name: "Speak" }));
    act(() => FakeRecognition.last!.onerror?.({ error: "language-not-supported" }));
    expect(FakeRecognition.last!.lang).toBe("en-US");
    expect(FakeRecognition.last!.started).toBe(true);
  });

  it("explains a refused microphone", async () => {
    (window as unknown as Record<string, unknown>).webkitSpeechRecognition = FakeRecognition;
    render();
    await userEvent.click(screen.getByRole("button", { name: "Speak" }));
    act(() => { FakeRecognition.last!.onerror?.({ error: "not-allowed" }); FakeRecognition.last!.onend?.(); });
    expect(screen.getByText(/Allow microphone access/)).toBeTruthy();
  });
});
