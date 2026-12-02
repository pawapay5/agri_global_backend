// @vitest-environment happy-dom
import { cleanup, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FeedbackProvider } from "@/components/feedback/feedback";
import fr from "@/messages/fr.json";
import { renderWithIntl } from "@/test/render";

const h = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn() }));
vi.mock("@/lib/api/admin", async (orig) => ({
  ...(await orig<object>()),
  useCountries: () => ({ data: [{ iso2: "GH", name: { en: "Ghana" }, locales: ["en-GH", "tw", "ee", "dag", "ha"] }, { iso2: "CI", name: { en: "Côte d'Ivoire" }, locales: ["fr-CI", "bci"] }] }),
  useTableMutations: () => ({ create: { mutate: h.create, isPending: false }, update: { mutate: h.update, isPending: false } }),
}));
vi.mock("@/lib/api/queries", () => ({ useCommodities: () => ({ data: { data: [{ id: "maize-id", name: { en: "Maize" } }] } }) }));

const m = await import("./admin-advice");
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("advice conditions", () => {
  it("read a single comparison or a flat all/any list as rows, and write them back the same way", () => {
    expect(m.conditionRows({ metric: "precip_max_3d", op: ">=", value: 60 })).toEqual({ mode: "all", rows: [{ metric: "precip_max_3d", op: ">=", value: "60" }] });
    const any = { any: [{ metric: "temp_max", op: ">=", value: 38 }, { metric: "dry_days_ahead", op: ">=", value: 6 }] };
    const rows = m.conditionRows(any as never)!;
    expect(rows.mode).toBe("any");
    expect(m.conditionFromRows(rows.mode, rows.rows)).toEqual(any);
    expect(m.conditionFromRows("all", [{ metric: "temp_max", op: ">", value: "35" }])).toEqual({ metric: "temp_max", op: ">", value: 35 });
  });
  it("leaves nested conditions alone (too complex for the form)", () => {
    const nested = { all: [{ metric: "temp_mean", op: ">=", value: 24 }, { any: [{ metric: "humidity_mean", op: ">=", value: 70 }] }] };
    expect(m.conditionRows(nested as never)).toBeNull();
    const d = m.adviceDraft({ id: "r1", code: "fungal_risk", severity: "warning", active: true, months: [], condition: nested, i18n_key: "advice.fungal_risk", message: {} }, "GH");
    expect(d.complex).toBe(true);
    expect(m.adviceBody(d)).not.toHaveProperty("condition"); // kept exactly as stored
  });
});

describe("advice rules", () => {
  it("need a code, numbers in every condition, and words for farmers", () => {
    const d = m.adviceDraft(null, "GH");
    expect(m.validateAdvice(d)).toEqual({ code: "arCodeBad", rows: "arRowsBad", messageEn: "arMessageRequired" });
    expect(m.validateAdvice({ ...d, code: "flood_watch", rows: [{ metric: "precip_max_3d", op: ">=", value: "80" }], messageEn: "Move stock to high ground." })).toEqual({});
  });
  it("built-in rules don't need new text, and keep their built-in key", () => {
    const row = { id: "r1", country_iso2: "GH", code: "heavy_rain", severity: "warning", active: true, months: [], condition: { metric: "precip_max_3d", op: ">=", value: 60 }, i18n_key: "advice.heavy_rain", message: {} };
    const d = m.adviceDraft(row, "GH");
    expect(m.validateAdvice(d)).toEqual({});
    expect(m.adviceBody({ ...d, months: [10, 4] })).toEqual({
      country_iso2: "GH", commodity_id: null, code: "heavy_rain", severity: "warning", active: true, months: [4, 10], message: {},
      condition: { metric: "precip_max_3d", op: ">=", value: 60 },
    });
  });
});

describe("advice rule form", () => {
  it("builds a rule from rows and saves it with the farmers' text", async () => {
    renderWithIntl(<FeedbackProvider><m.AdviceRuleForm row={null} onClose={vi.fn()} onJson={vi.fn()} /></FeedbackProvider>);
    // The hint shows the placeholders literally (they're escaped in the message catalogue).
    expect(screen.getByText(/\{\{mm\}\} for rain/)).toBeTruthy();
    await userEvent.click(screen.getByLabelText("Short code"));
    await userEvent.paste("Flood Watch");
    await userEvent.click(screen.getByLabelText("Value 1"));
    await userEvent.paste("80");
    await userEvent.click(screen.getByRole("button", { name: "Add a condition" }));
    await userEvent.selectOptions(screen.getByLabelText("Weather measure 2"), "wind_max");
    await userEvent.click(screen.getByLabelText("Value 2"));
    await userEvent.paste("50");
    await userEvent.selectOptions(screen.getByLabelText("Match all or any"), "any");
    await userEvent.click(screen.getByLabelText("English"));
    await userEvent.paste("Storm risk ({{mm}} mm). Secure stores and stake young plants.");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(h.create.mock.calls[0]![0]).toMatchObject({
      code: "flood_watch", severity: "warning", active: true,
      condition: { any: [{ metric: "precip_max_3d", op: ">=", value: 80 }, { metric: "wind_max", op: ">=", value: 50 }] },
      message: { en: "Storm risk ({{mm}} mm). Secure stores and stake young plants." },
    });
  });

  it("the French hint renders too (escaped placeholders)", () => {
    renderWithIntl(<FeedbackProvider><m.AdviceRuleForm row={null} onClose={vi.fn()} onJson={vi.fn()} /></FeedbackProvider>, { locale: "fr" });
    expect(fr.adm.arMessageHint).toContain("'{{mm}}'");
  });
});

describe("advice translations", () => {
  it("offer the rule's country languages, or every country's for an all-country rule", () => {
    const cs = [{ iso2: "GH", locales: ["en-GH", "tw", "ee", "dag", "ha"] }, { iso2: "CI", locales: ["fr-CI", "bci"] }];
    expect(m.translationLangs(cs, "GH", {})).toEqual(["dag", "ee", "ha", "tw"]);
    expect(m.translationLangs(cs, "", {})).toEqual(["bci", "dag", "ee", "ha", "tw"]);
    expect(m.translationLangs(cs, "GH", { ga: "Ga text" })).toContain("ga"); // already written ones stay editable
  });
  it("save alongside English and French, and an emptied one is removed", () => {
    const row = { id: "r1", country_iso2: "GH", code: "heavy_rain", severity: "warning", active: true, months: [], i18n_key: "advice.heavy_rain",
      condition: { metric: "precip_max_3d", op: ">=", value: 60 }, message: { tw: "Old Twi", ee: "Ewe" } };
    const d = m.adviceDraft(row, "GH");
    expect(d.others).toEqual({ tw: "Old Twi", ee: "Ewe" });
    expect(m.validateAdvice(d)).toEqual({}); // a built-in rule can have translations without its own English
    expect(m.adviceBody({ ...d, others: { tw: " New Twi ", ee: "" } }).message).toEqual({ tw: "New Twi" });
  });
  it("show a box per Ghana language and send what was typed", async () => {
    renderWithIntl(<FeedbackProvider><m.AdviceRuleForm row={null} onClose={vi.fn()} onJson={vi.fn()} /></FeedbackProvider>);
    expect(screen.getByLabelText(/^Dagbani \(dag\)/)).toBeTruthy();
    expect(screen.queryByLabelText(/\(bci\)/)).toBeNull();
    await userEvent.click(screen.getByLabelText(/\(tw\)/));
    await userEvent.paste("Twi advice");
    await userEvent.click(screen.getByLabelText("Short code"));
    await userEvent.paste("flood_watch");
    await userEvent.click(screen.getByLabelText("Value 1"));
    await userEvent.paste("60");
    await userEvent.click(screen.getByLabelText("English"));
    await userEvent.paste("Heavy rain: clear drains.");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(h.create.mock.calls[0]![0].message).toEqual({ en: "Heavy rain: clear drains.", tw: "Twi advice" });
  });
});
