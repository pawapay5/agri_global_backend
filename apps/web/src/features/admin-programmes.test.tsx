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
  useTableMutations: () => ({ create: { mutate: h.create, isPending: false }, update: { mutate: h.update, isPending: false } }),
}));
vi.mock("@/lib/api/queries", () => ({
  useCommodities: () => ({ data: { data: [{ id: "maize-id", name: { en: "Maize" } }] } }),
  useRegions: () => ({ data: [{ id: "bono-id", name: { en: "Bono" } }] }),
}));

const m = await import("./admin-programmes");
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("programmes", () => {
  it("need a title; dates in order; a real web link", () => {
    const d = m.programmeDraft(null, "GH");
    expect(m.validateProgramme(d)).toEqual({ title: "pgTitleRequired" });
    expect(m.validateProgramme({ ...d, title: { en: "Planting for Food and Jobs", fr: "" }, opensAt: "2026-12-10", closesAt: "2026-12-01", url: "not a link" }))
      .toEqual({ closesAt: "pgClosesBeforeOpens", url: "pgUrlBad" });
  });
  it("save in the format the farmer page reads, keeping other languages", () => {
    const row = { id: "p1", country_iso2: "GH", kind: "subsidy", title: { en: "Fertiliser subsidy", tw: "Twi" }, body: {}, eligibility: {}, agency: "MoFA",
      commodity_ids: ["maize-id"], region_ids: [], opens_at: "2026-12-01", closes_at: "2027-01-31", url: "https://mofa.gov.gh", status: "published" };
    const d = m.programmeDraft(row, "GH");
    expect(m.programmeBody({ ...d, eligibility: { en: "Registered farmers", fr: "" } })).toEqual({
      country_iso2: "GH", kind: "subsidy", title: { en: "Fertiliser subsidy", tw: "Twi" }, body: {}, eligibility: { en: "Registered farmers" }, agency: "MoFA",
      commodity_ids: ["maize-id"], region_ids: [], opens_at: "2026-12-01", closes_at: "2027-01-31", url: "https://mofa.gov.gh", status: "published",
    });
  });
  it("the form saves a draft programme for chosen crops and regions", async () => {
    renderWithIntl(<FeedbackProvider><m.ProgrammeForm row={null} onClose={vi.fn()} onJson={vi.fn()} /></FeedbackProvider>);
    await userEvent.click(screen.getByLabelText("Title (English)"));
    await userEvent.paste("Planting for Food and Jobs");
    await userEvent.selectOptions(screen.getByLabelText("Kind"), "subsidy");
    await userEvent.click(screen.getByLabelText("Maize"));
    await userEvent.click(screen.getByLabelText("Bono"));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(h.create.mock.calls[0]![0]).toMatchObject({ kind: "subsidy", title: { en: "Planting for Food and Jobs" }, commodity_ids: ["maize-id"], region_ids: ["bono-id"], status: "draft" });
  });
});

describe("training items", () => {
  it("events need a start time, and can't end before they start", () => {
    const d = { ...m.trainingDraft(null, "GH"), title: { en: "Maize field day", fr: "" }, kind: "event" };
    expect(m.validateTraining(d)).toEqual({ startsAt: "tiStartRequired" });
    expect(m.validateTraining({ ...d, startsAt: "2026-12-05T09:00", endsAt: "2026-12-05T08:00" })).toEqual({ endsAt: "tiEndsBeforeStarts" });
    expect(m.validateTraining({ ...d, kind: "article" })).toEqual({});
  });
  it("times round-trip between the form and storage; 'all countries' is stored as none", () => {
    expect(m.fromLocalInput(m.toLocalInput("2026-12-05T09:30:00.000Z"))).toBe("2026-12-05T09:30:00.000Z");
    expect(m.fromLocalInput("")).toBeNull();
    expect(m.trainingBody({ ...m.trainingDraft(null, "GH"), country: "", title: { en: "Storing grain", fr: "" } })).toMatchObject({ country_iso2: null, starts_at: null, region_id: null });
  });
  it("the form shows time and venue only for events and courses", async () => {
    renderWithIntl(<FeedbackProvider><m.TrainingForm row={null} onClose={vi.fn()} onJson={vi.fn()} /></FeedbackProvider>);
    expect(screen.queryByLabelText(/^Starts/)).toBeNull();
    await userEvent.selectOptions(screen.getByLabelText("Kind"), "event");
    expect(screen.getByLabelText("Starts")).toBeTruthy();
    await userEvent.click(screen.getByLabelText("Title (English)"));
    await userEvent.paste("Maize field day");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(h.create).not.toHaveBeenCalled();
    expect(screen.getByText("Events need a start date and time.")).toBeTruthy();
  });
});
