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
  useAdminTable: () => ({ data: { pages: [{ data: [
    { code: "npk_15_15_15", name: { en: "NPK 15-15-15" }, country_iso2: "GH" },
    { code: "soa", name: { en: "Sulphate of Ammonia" }, country_iso2: "GH" },
  ] }] } }),
  useTableMutations: () => ({ create: { mutate: h.create, isPending: false }, update: { mutate: h.update, isPending: false } }),
}));
vi.mock("@/lib/api/queries", () => ({
  useCommodities: () => ({ data: { data: [{ id: "maize-id", name: { en: "Maize" } }] } }),
  useRegions: () => ({ data: [{ id: "bono-id", name: { en: "Bono" } }] }),
}));

const { draftFromRow, FertiliserRuleForm, ruleBody, validateRule } = await import("./admin-fertiliser");

afterEach(() => { cleanup(); vi.clearAllMocks(); });

const good = () => ({
  country: "GH", commodityId: "maize-id", regionId: "", farmingType: "", notesEn: "", notesFr: "", source: "MoFA maize guide, 2023, p. 12",
  applications: [{ stage: "basal", productCode: "npk_15_15_15", rate: "250", timingEn: "At planting", timingFr: "", methodEn: "", methodFr: "" }],
});

describe("fertiliser plan rules", () => {
  it("needs a crop, a source and at least one complete application", () => {
    expect(validateRule(good())).toEqual({});
    const e = validateRule({ ...good(), commodityId: "", source: "x", applications: [{ ...good().applications[0]!, productCode: "", rate: "0", timingEn: "" }] });
    expect(e).toMatchObject({ commodityId: "frCropRequired", source: "frSourceRequired", apps: { 0: { productCode: "frProductRequired", rate: "frRateBad", timingEn: "frTimingRequired" } } });
    expect(validateRule({ ...good(), applications: [] }).applications).toBe("frAppRequired");
  });
  it("catches an impossible rate (a typo with an extra zero)", () => {
    expect(validateRule({ ...good(), applications: [{ ...good().applications[0]!, rate: "25000" }] }).apps?.[0]?.rate).toBe("frRateBad");
  });
  it("saves in the format the calculator reads", () => {
    expect(ruleBody({ ...good(), regionId: "bono-id", notesEn: "Use a soil test if you can." })).toEqual({
      country_iso2: "GH", commodity_id: "maize-id", region_id: "bono-id", farming_type: null,
      applications: [{ stage: "basal", productCode: "npk_15_15_15", rateKgPerHa: 250, timing: { en: "At planting" } }],
      notes: { en: "Use a soil test if you can." }, source: "MoFA maize guide, 2023, p. 12",
    });
  });
  it("editing keeps translations the form doesn't show (e.g. Twi)", () => {
    const row = { id: "r1", country_iso2: "GH", commodity_id: "maize-id", region_id: null, farming_type: null, source: "MoFA",
      applications: [{ stage: "basal", productCode: "npk_15_15_15", rateKgPerHa: 250, timing: { en: "At planting", tw: "Bere a woredua" } }], notes: { tw: "Twi note" } };
    const d = draftFromRow(row, "GH");
    expect(d.applications[0]).toMatchObject({ rate: "250", timingEn: "At planting" });
    const body = ruleBody({ ...d, applications: [{ ...d.applications[0]!, timingEn: "When planting" }] });
    expect((body.applications as { timing: Record<string, string> }[])[0]!.timing).toEqual({ en: "When planting", tw: "Bere a woredua" });
    expect(body.notes).toEqual({ tw: "Twi note" });
  });
});

describe("fertiliser plan form", () => {
  const open = () => renderWithIntl(<FeedbackProvider><FertiliserRuleForm row={null} onClose={vi.fn()} onJson={vi.fn()} /></FeedbackProvider>);

  it("creates a draft plan from the form, no JSON needed", async () => {
    open();
    await userEvent.selectOptions(screen.getByLabelText("Crop"), "maize-id");
    await userEvent.selectOptions(screen.getByLabelText("Product"), "npk_15_15_15");
    await userEvent.type(screen.getByLabelText("Rate (kg per hectare)"), "250");
    await userEvent.type(screen.getByLabelText("When (English)"), "At planting");
    await userEvent.type(screen.getByLabelText(/^Source/), "MoFA maize guide, 2023");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(h.create).toHaveBeenCalledTimes(1);
    expect(h.create.mock.calls[0]![0]).toMatchObject({ commodity_id: "maize-id", applications: [{ productCode: "npk_15_15_15", rateKgPerHa: 250 }], source: "MoFA maize guide, 2023" });
  });

  it("won't save a plan without a source or with a missing rate", async () => {
    open();
    await userEvent.selectOptions(screen.getByLabelText("Crop"), "maize-id");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(h.create).not.toHaveBeenCalled();
    expect(screen.getByText("Say where this recommendation comes from.")).toBeTruthy();
    expect(screen.getByText("Enter kilograms per hectare, more than 0 and up to 2,000.")).toBeTruthy();
  });

  it("can add a second application (e.g. top dressing)", async () => {
    open();
    await userEvent.click(screen.getByRole("button", { name: "Add another application" }));
    expect(screen.getByText("Application 2")).toBeTruthy();
    expect((screen.getAllByLabelText("Stage")[1] as HTMLSelectElement).value).toBe("top_dress");
  });
});
