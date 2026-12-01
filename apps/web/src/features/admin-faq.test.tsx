// @vitest-environment happy-dom
import { cleanup, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FeedbackProvider } from "@/components/feedback/feedback";
import { renderWithIntl } from "@/test/render";

const h = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn() }));
vi.mock("@/lib/api/admin", async (orig) => ({
  ...(await orig<object>()),
  useCountries: () => ({ data: [{ iso2: "GH", name: { en: "Ghana" } }] }),
  useAdminTable: () => ({ data: { pages: [{ data: [{ category: "prices" }, { category: "account" }, { category: "prices" }] }] } }),
  useTableMutations: () => ({ create: { mutate: h.create, isPending: false }, update: { mutate: h.update, isPending: false } }),
}));

const { FaqForm, faqBody, faqDraft, validateFaq } = await import("./admin-faq");
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("FAQs", () => {
  it("need a category, a question, an answer and a whole-number order", () => {
    const d = faqDraft(null, "GH");
    expect(validateFaq(d)).toEqual({ category: "fqCategoryRequired", questionEn: "fqQuestionRequired", answerEn: "fqAnswerRequired" });
    expect(validateFaq({ ...d, category: "prices", questionEn: "Where do prices come from?", answerEn: "From markets, enumerators and WFP.", sortOrder: "1.5" }).sortOrder).toBe("fqOrderBad");
  });
  it("save in the format the Help page reads, keeping other languages", () => {
    const row = { id: "f1", country_iso2: null, category: "prices", question: { en: "Where do prices come from?", tw: "Twi" }, answer: { en: "From markets." }, sort_order: 10, published: true };
    const d = faqDraft(row, "GH");
    expect(d.country).toBe("");
    expect(faqBody({ ...d, category: " Prices ", answerFr: "Des marchés." })).toEqual({
      country_iso2: null, category: "prices", question: { en: "Where do prices come from?", tw: "Twi" }, answer: { en: "From markets.", fr: "Des marchés." }, sort_order: 10, published: true,
    });
  });
});

describe("FAQ form", () => {
  it("suggests existing categories and saves a published question", async () => {
    renderWithIntl(<FeedbackProvider><FaqForm row={null} onClose={vi.fn()} onJson={vi.fn()} /></FeedbackProvider>);
    expect([...document.querySelectorAll("#fq-categories option")].map((o) => (o as HTMLOptionElement).value)).toEqual(["account", "prices"]);
    await userEvent.click(screen.getByLabelText("Category"));
    await userEvent.paste("alerts");
    await userEvent.click(screen.getByLabelText("Question (English)"));
    await userEvent.paste("How do I set a price alert?");
    await userEvent.click(screen.getByLabelText("Answer (English)"));
    await userEvent.paste("Open a crop, tap Alert and choose the price.");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(h.create.mock.calls[0]![0]).toMatchObject({ country_iso2: "GH", category: "alerts", question: { en: "How do I set a price alert?" }, sort_order: 0, published: true });
  });
});
