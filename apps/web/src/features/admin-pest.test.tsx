// @vitest-environment happy-dom
import { cleanup, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FeedbackProvider } from "@/components/feedback/feedback";
import { renderWithIntl } from "@/test/render";

const h = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn(), add: vi.fn(), remove: vi.fn(), photos: [] as unknown[] }));
vi.mock("@/lib/api/admin", async (orig) => ({
  ...(await orig<object>()),
  useCountries: () => ({ data: [{ iso2: "GH", name: { en: "Ghana" } }] }),
  useTableMutations: () => ({ create: { mutate: h.create, isPending: false }, update: { mutate: h.update, isPending: false } }),
  usePestPhotos: () => ({ list: { data: { id: "p1", photos: h.photos } }, add: { mutate: h.add, isPending: false }, remove: { mutate: h.remove, isPending: false } }),
}));
vi.mock("@/lib/api/queries", () => ({ useCommodities: () => ({ data: { data: [{ id: "maize-id", name: { en: "Maize" } }, { id: "yam-id", name: { en: "Yam" } }] } }) }));

const { PestForm, pestBody, pestDraftFromRow, validatePest } = await import("./admin-pest");

afterEach(() => { cleanup(); vi.clearAllMocks(); h.photos = []; });

describe("pest and disease entries", () => {
  it("need a kind, an English name and the symptoms", () => {
    const d = pestDraftFromRow(null, "GH");
    expect(validatePest(d)).toEqual({ nameEn: "pdNameRequired", symptomsEn: "pdSymptomsRequired" });
    d.nameEn = "Fall armyworm"; d.text.symptoms.en = "Ragged holes in young leaves and sawdust-like droppings in the funnel.";
    expect(validatePest(d)).toEqual({});
  });

  it("save in the format the pages read, keeping languages the form doesn't show", () => {
    const row = { id: "p1", country_iso2: "GH", kind: "pest", name: { en: "Fall armyworm", tw: "Twi name" }, scientific_name: "Spodoptera frugiperda",
      commodity_ids: ["maize-id"], symptoms: { en: "Holes in leaves", tw: "Twi symptoms" }, organic_control: {}, chemical_control: {}, prevention: { en: "Plant early" } };
    const d = pestDraftFromRow(row, "GH");
    d.text.organic.en = "Pick and crush egg masses.";
    expect(pestBody(d)).toEqual({
      country_iso2: "GH", kind: "pest", name: { en: "Fall armyworm", tw: "Twi name" }, scientific_name: "Spodoptera frugiperda", commodity_ids: ["maize-id"],
      symptoms: { en: "Holes in leaves", tw: "Twi symptoms" }, organic_control: { en: "Pick and crush egg masses." }, chemical_control: {}, prevention: { en: "Plant early" },
    });
  });

  it("an entry for all countries has no country", () => {
    expect(pestBody({ ...pestDraftFromRow(null, "GH"), country: "" }).country_iso2).toBeNull();
  });
});

describe("pest and disease form", () => {
  it("creates an entry, then stays open to add photos", async () => {
    h.create.mockImplementation((_b: unknown, o: { onSuccess: (r: unknown) => void }) => o.onSuccess({ id: "p1" }));
    renderWithIntl(<FeedbackProvider><PestForm row={null} onClose={vi.fn()} onJson={vi.fn()} /></FeedbackProvider>);
    expect(screen.getByText("Save the entry first, then add photos here.")).toBeTruthy();
    await userEvent.type(screen.getByLabelText("Name (English)"), "Fall armyworm");
    await userEvent.click(screen.getByLabelText("Maize"));
    await userEvent.type(screen.getByLabelText("English", { selector: "#pd-symptoms" }), "Ragged holes in young leaves.");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(h.create.mock.calls[0]![0]).toMatchObject({ kind: "pest", name: { en: "Fall armyworm" }, commodity_ids: ["maize-id"], symptoms: { en: "Ragged holes in young leaves." } });
    expect(await screen.findByRole("button", { name: "Add photo" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Edit pest or disease" })).toBeTruthy();
  });

  it("won't save without a name and symptoms", async () => {
    renderWithIntl(<FeedbackProvider><PestForm row={null} onClose={vi.fn()} onJson={vi.fn()} /></FeedbackProvider>);
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(h.create).not.toHaveBeenCalled();
    expect(screen.getByText("Enter the name in English.")).toBeTruthy();
  });

  it("shows existing photos with their credit, and can remove one", async () => {
    h.photos = [{ index: 0, urls: { thumb: "https://img/t.webp" }, caption: { en: "Larvae" }, credit: "CSIR-CRI" }];
    renderWithIntl(<FeedbackProvider><PestForm row={{ id: "p1", kind: "pest", name: { en: "Fall armyworm" }, symptoms: { en: "Holes in the leaves" } }} onClose={vi.fn()} onJson={vi.fn()} /></FeedbackProvider>);
    expect(screen.getByText("Larvae · CSIR-CRI")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Remove photo 1" }));
    expect(h.remove.mock.calls[0]![0]).toBe(0);
  });
});
