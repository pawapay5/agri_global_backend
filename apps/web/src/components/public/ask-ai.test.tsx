// @vitest-environment happy-dom
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@/test/render";

const h = vi.hoisted(() => {
  class ApiError extends Error { constructor(readonly status: number, readonly code: string, readonly detail?: string) { super(detail ?? code); } }
  return { ApiError, GET: vi.fn(), POST: vi.fn(), path: "/en/gh/prices/maize", role: null as string | null };
});
vi.mock("@/lib/api/browser", () => ({
  api: { GET: h.GET, POST: h.POST },
  ApiError: h.ApiError,
  unwrap: async (p: Promise<{ data?: unknown; error?: { code: string; detail?: string }; status?: number }>) => {
    const r = await p;
    if (r.error) throw new h.ApiError(r.status ?? 400, r.error.code, r.error.detail);
    return r.data;
  },
}));
vi.mock("next/navigation", () => ({ usePathname: () => h.path }));
vi.mock("@/i18n/navigation", () => ({ Link: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));
vi.mock("@/components/shell/signed-in", () => ({ useSignedInRole: () => h.role }));

const { AskAi, pageCountry, startLanguage } = await import("./ask-ai");

const answer = (over: Record<string, unknown> = {}) => ({
  id: "m1", conversationId: "c1", language: "eng", inputMode: "text", question: "Maize in Techiman?", questionEnglish: "Maize in Techiman?",
  answer: "Maize is GHS 4.20 per kg in Techiman.", answerEnglish: "Maize is GHS 4.20 per kg in Techiman.", translated: false, numbersPreserved: true,
  facts: [], hasVoice: false, createdAt: "2026-12-01T10:00:00Z", ...over,
});

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks(); h.role = null; h.path = "/en/gh/prices/maize";
  h.GET.mockImplementation(async (path: string) => path === "/v1/assistant/public/status"
    ? { data: { enabled: true, translation: true, dailyLimit: 5, remainingToday: 5, languages: [{ code: "eng", name: "English", voice: false }, { code: "twi", name: "Twi", voice: true }] } }
    : { data: { enabled: true, translation: true, dailyLimit: 20, usedToday: 2, retentionDays: 90, languages: [{ code: "eng", name: "English", voice: false }] } });
});

describe("helpers", () => {
  it("answers use the country of the page being viewed", () => {
    expect(pageCountry("/en/gh/prices/maize")).toBe("GH");
    expect(pageCountry("/fr/ng/markets")).toBe("NG");
    expect(pageCountry("/en/help")).toBe("GH");
    expect(pageCountry("/en")).toBe("GH");
  });
  it("English and French readers start in English; Twi readers in Twi", () => {
    expect(startLanguage("en", ["eng", "twi"])).toBe("eng");
    expect(startLanguage("fr", ["eng", "twi"])).toBe("eng");
    expect(startLanguage("tw", ["eng", "twi"])).toBe("twi");
    expect(startLanguage("tw", ["eng"])).toBe("eng"); // no Khaya key: English only
  });
});

describe("Ask AI button on public pages", () => {
  it("is a fixed button that loads nothing until it's opened", () => {
    renderWithIntl(<AskAi />);
    const b = screen.getByRole("button", { name: "Ask AI" });
    expect(b.className).toContain("fixed");
    expect(h.GET).not.toHaveBeenCalled();
  });

  it("a visitor asks (here by tapping a suggestion) and gets an answer from the public assistant for the page's country", async () => {
    h.POST.mockResolvedValue({ data: answer({ remainingToday: 4 }) });
    renderWithIntl(<AskAi />);
    await userEvent.click(screen.getByRole("button", { name: "Ask AI" }));
    expect(await screen.findByRole("dialog", { name: "Ask AgriPrice AI" })).toBeTruthy();
    expect(await screen.findByText("5 questions left today")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "What is the price of maize in Techiman today?" }));
    expect(await screen.findByText("Maize is GHS 4.20 per kg in Techiman.")).toBeTruthy();
    const [path, init] = h.POST.mock.calls[0] as [string, { body: Record<string, unknown> }];
    expect(path).toBe("/v1/assistant/public/messages");
    expect(init.body).toEqual({ language: "eng", text: "What is the price of maize in Techiman today?", country: "GH" });
    expect(screen.getByText("4 questions left today")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Create a free account for more" })).toBeTruthy();
  });

  it("follow-up questions continue the same conversation", async () => {
    h.POST.mockResolvedValueOnce({ data: answer({ remainingToday: 4 }) }).mockResolvedValueOnce({ data: answer({ id: "m2", answer: "In Kumasi it is GHS 4.50 per kg.", remainingToday: 3 }) });
    renderWithIntl(<AskAi />);
    await userEvent.click(screen.getByRole("button", { name: "Ask AI" }));
    const box = await screen.findByLabelText("Your question");
    await userEvent.type(box, "Maize in Techiman?{Enter}");
    await screen.findByText("Maize is GHS 4.20 per kg in Techiman.");
    await userEvent.type(box, "And in Kumasi?{Enter}");
    await screen.findByText("In Kumasi it is GHS 4.50 per kg.");
    expect((h.POST.mock.calls[1] as [string, { body: Record<string, unknown> }])[1].body).toMatchObject({ conversationId: "c1" });
  });

  it("signed-in users use their own assistant and allowance", async () => {
    h.role = "farmer";
    h.POST.mockResolvedValue({ data: answer() });
    renderWithIntl(<AskAi />);
    await userEvent.click(screen.getByRole("button", { name: "Ask AI" }));
    expect(await screen.findByText("18 questions left today")).toBeTruthy();
    await userEvent.type(await screen.findByLabelText("Your question"), "Maize?{Enter}");
    await screen.findByText("Maize is GHS 4.20 per kg in Techiman.");
    expect(h.POST.mock.calls[0]![0]).toBe("/v1/assistant/messages");
    expect(screen.getByRole("link", { name: /Open the full assistant/ })).toBeTruthy();
  });

  it("says why when the daily limit is reached", async () => {
    h.POST.mockResolvedValue({ error: { code: "assistant_public_limit", detail: "You've asked 5 questions today. Create a free account for more, or come back tomorrow." }, status: 429 });
    renderWithIntl(<AskAi />);
    await userEvent.click(screen.getByRole("button", { name: "Ask AI" }));
    await userEvent.type(await screen.findByLabelText("Your question"), "Maize?{Enter}");
    await waitFor(() => expect(screen.getAllByText(/You've asked 5 questions today/).length).toBeGreaterThan(0));
  });

  it("explains when the assistant is switched off", async () => {
    h.GET.mockResolvedValue({ data: { enabled: false, translation: false, dailyLimit: 5, remainingToday: 5, languages: [] } });
    renderWithIntl(<AskAi />);
    await userEvent.click(screen.getByRole("button", { name: "Ask AI" }));
    expect(await screen.findByText(/isn't available right now/)).toBeTruthy();
  });
});
