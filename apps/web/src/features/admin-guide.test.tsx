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
vi.mock("@/lib/api/queries", () => ({ useCommodities: () => ({ data: { data: [{ id: "maize-id", name: { en: "Maize" } }] } }) }));

const { CropGuideForm, guideBody, guideDraftFromRow, sectionKeys, validateGuide } = await import("./admin-guide");

afterEach(() => { cleanup(); vi.clearAllMocks(); });

const sec = (key: string, titleEn: string, bodyEn = "Clear the land two weeks before planting and remove stumps.") => ({ key, titleEn, titleFr: "", bodyEn, bodyFr: "" });

describe("crop guide rules", () => {
  it("each section gets a unique key for the table of contents", () => {
    expect(sectionKeys([sec("planting", "Planting"), sec("custom", "Spacing & depth"), sec("custom", "Spacing & depth"), sec("planting", "Planting again")]))
      .toEqual(["planting", "spacing_depth", "spacing_depth_2", "planting_2"]);
  });
  it("needs a crop, a title and complete sections", () => {
    const d = { ...guideDraftFromRow(null, "GH"), sections: [sec("planting", "", "too short")] };
    expect(validateGuide(d)).toEqual({ commodityId: "frCropRequired", titleEn: "cgTitleRequired", secs: { 0: { titleEn: "cgSectionTitleRequired", bodyEn: "cgSectionBodyRequired" } } });
    expect(validateGuide({ ...d, sections: [] }).sections).toBe("cgSectionRequired");
  });
  it("saves in the format the guide pages read, keeping languages the form doesn't show", () => {
    const row = { id: "g1", country_iso2: "GH", commodity_id: "maize-id", title: { en: "Growing maize", tw: "Twi title" }, summary: {},
      sections: [{ key: "planting", title: { en: "Planting", tw: "Dua" }, body: { en: "Plant at the start of the rains, two seeds per hole.", tw: "Twi body" } }] };
    const d = guideDraftFromRow(row, "GH");
    d.sections[0]!.bodyEn = "Plant at the start of the main rains, two seeds per hole.";
    expect(guideBody(d)).toEqual({
      country_iso2: "GH", commodity_id: "maize-id", title: { en: "Growing maize", tw: "Twi title" }, summary: {},
      sections: [{ key: "planting", title: { en: "Planting", tw: "Dua" }, body: { en: "Plant at the start of the main rains, two seeds per hole.", tw: "Twi body" } }],
    });
  });
});

describe("crop guide form", () => {
  const open = () => renderWithIntl(<FeedbackProvider><CropGuideForm row={null} onClose={vi.fn()} onJson={vi.fn()} /></FeedbackProvider>);

  it("starts with standard sections, and saves a complete guide as a draft", async () => {
    open();
    expect((screen.getAllByLabelText("Section title (English)") as HTMLInputElement[]).map((i) => i.value)).toEqual(["Land preparation", "Planting", "Harvesting"]);
    await userEvent.selectOptions(screen.getByLabelText("Crop"), "maize-id");
    await userEvent.click(screen.getByLabelText("Title (English)"));
    await userEvent.paste("Growing maize in Ghana");
    for (const box of screen.getAllByLabelText("Text (English)")) { await userEvent.click(box); await userEvent.paste("Follow these steps carefully for a good harvest."); }
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(h.create).toHaveBeenCalledTimes(1);
    const body = h.create.mock.calls[0]![0] as { sections: { key: string }[]; title: Record<string, string> };
    expect(body.title).toEqual({ en: "Growing maize in Ghana" });
    expect(body.sections.map((s) => s.key)).toEqual(["land_preparation", "planting", "harvesting"]);
  });

  it("adds, reorders and removes sections", async () => {
    open();
    await userEvent.selectOptions(screen.getByLabelText("Add a section"), "storage");
    await userEvent.click(screen.getByRole("button", { name: "Add section" }));
    await userEvent.click(screen.getByRole("button", { name: "Move section 4 up" }));
    await userEvent.click(screen.getByRole("button", { name: "Remove section 1" }));
    expect((screen.getAllByLabelText("Section title (English)") as HTMLInputElement[]).map((i) => i.value)).toEqual(["Planting", "Storage", "Harvesting"]);
  });

  it("previews a section as farmers will see it", async () => {
    open();
    await userEvent.click(screen.getAllByLabelText("Text (English)")[0]!);
    await userEvent.paste("Clear the land.\n\n- Remove stumps\n- Burn nothing");
    await userEvent.click(screen.getAllByRole("button", { name: "Preview" })[0]!);
    expect(screen.getByText("Remove stumps").closest("li")).toBeTruthy(); // rendered as a bullet list
    expect(screen.queryAllByLabelText("Text (English)")).toHaveLength(2); // the previewed section shows rendered text instead of the box
  });

  it("won't save an incomplete guide", async () => {
    open();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(h.create).not.toHaveBeenCalled();
    expect(screen.getByText("Enter the title in English.")).toBeTruthy();
  });
});
