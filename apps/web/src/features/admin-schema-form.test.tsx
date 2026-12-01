// @vitest-environment happy-dom
import { cleanup, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FeedbackProvider } from "@/components/feedback/feedback";
import en from "@/messages/en.json";
import fr from "@/messages/fr.json";
import { renderWithIntl } from "@/test/render";

const h = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn() }));
vi.mock("@/lib/api/admin", async (orig) => ({
  ...(await orig<object>()),
  useCountries: () => ({ data: [{ iso2: "GH", name: { en: "Ghana" } }] }),
  useAdminTable: (table: string) => ({
    data: { pages: [{ data: table === "units" ? [{ code: "kg", name: { en: "Kilogram" } }, { code: "bag_50kg", name: { en: "50 kg bag" } }]
      : table === "commodities" ? [{ id: "maize-id", code: "maize_white", name: { en: "White maize" } }]
      : [{ id: "cat-id", code: "cereals", name: { en: "Cereals" } }] }] },
    hasNextPage: false, isFetchingNextPage: false, fetchNextPage: vi.fn(),
  }),
  useTableMutations: () => ({ create: { mutate: h.create, isPending: false }, update: { mutate: h.update, isPending: false } }),
}));
vi.mock("@/lib/api/queries", () => ({ useRegions: () => ({ data: [{ id: "bono-id", name: { en: "Bono East" } }] }) }));

const { bodyFor, draftFor, SchemaForm, SCHEMAS, validate } = await import("./admin-schema-form");
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const TABLES = ["help_articles", "commodity_categories", "commodities", "varieties", "units", "commodity_unit_conversions", "markets", "regions", "data_sources", "crop_calendars", "holidays", "fertiliser_products"] as const;

describe("forms for the reference and content tables", () => {
  it("cover all twelve tables, with every label and description written in English and French", () => {
    for (const t of TABLES) {
      expect(SCHEMAS[t], t).toBeTruthy();
      for (const m of [en.adm, fr.adm] as Record<string, string>[]) {
        for (const k of [`sfNew_${t}`, `sfEdit_${t}`, `sfIntro_${t}`]) expect(m[k], k).toBeTruthy();
        for (const s of SCHEMAS[t]!) if (!["country", "geo", "published"].includes(s.kind)) expect(m[`sf_${s.key}`], `sf_${s.key}`).toBeTruthy();
      }
    }
  });

  it.each(TABLES)("%s opens as a form", (t) => {
    renderWithIntl(<FeedbackProvider><SchemaForm table={t} row={null} onClose={vi.fn()} onJson={vi.fn()} /></FeedbackProvider>);
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/adm\.sf/); // no missing-message keys shown
  });

  it("a crop saves with its category, unit and translations; its code can't change later", () => {
    const specs = SCHEMAS.commodities!;
    const d = draftFor(specs, null, "GH");
    expect(d.active).toBe(true);
    Object.assign(d, { code: "cowpea", name: { en: "Cowpea", fr: "Niébé" }, category_id: "cat-id", default_unit: "kg", perishability: "low", shelf_life_days: "365" });
    expect(validate(specs, d)).toEqual({});
    expect(bodyFor(specs, d, null)).toEqual({ code: "cowpea", name: { en: "Cowpea", fr: "Niébé" }, category_id: "cat-id", default_unit: "kg", perishability: "low", shelf_life_days: 365, hs_code: null, active: true });
    const row = { id: "c1", code: "cowpea", name: { en: "Cowpea", tw: "Twi" }, category_id: "cat-id", default_unit: "kg", perishability: "low", shelf_life_days: 365, hs_code: null, active: true };
    const edited = bodyFor(specs, { ...draftFor(specs, row, "GH"), code: "renamed" }, row);
    expect(edited).not.toHaveProperty("code");
    expect(edited.name).toEqual({ en: "Cowpea", tw: "Twi" });
  });

  it("a market needs its map point and stores market days as ISO weekdays", () => {
    const specs = SCHEMAS.markets!;
    const d = { ...draftFor(specs, null, "GH"), code: "techiman_main", name: { en: "Techiman Market", fr: "" }, type: "wholesale", operating_days: [3, 6] };
    expect(validate(specs, d)).toEqual({ geo: "sfGeoRequired" });
    const body = bodyFor(specs, { ...d, lat: "7.5833", lng: "-1.9333" }, null);
    expect(body).toMatchObject({ country_iso2: "GH", lat: 7.5833, lng: -1.9333, operating_days: [3, 6], aliases: [], active: true });
  });

  it("codes and numbers are checked", () => {
    const specs = SCHEMAS.fertiliser_products!;
    const d = { ...draftFor(specs, null, "GH"), code: "NPK 15", name: { en: "NPK", fr: "" }, n_pct: "150", bag_kg: "0" };
    expect(validate(specs, d)).toEqual({ code: "sfCodeBad", n_pct: "sfNumberBad", bag_kg: "sfNumberBad" });
  });

  it("help articles keep their first publication time, and settings must be valid JSON", () => {
    const specs = SCHEMAS.help_articles!;
    const row = { id: "a1", slug: "set-a-price-alert", country_iso2: null, title: { en: "Set a price alert" }, body: { en: "Open a crop…" }, tags: ["alerts"], published_at: "2026-11-01T10:00:00.000Z" };
    expect(bodyFor(specs, draftFor(specs, row, "GH"), row).published_at).toBe("2026-11-01T10:00:00.000Z");
    expect(bodyFor(specs, { ...draftFor(specs, row, "GH"), published_at: false }, row).published_at).toBeNull();
    const ds = SCHEMAS.data_sources!;
    expect(validate(ds, { ...draftFor(ds, null, "GH"), code: "wfp", name: "WFP", kind: "api", config: "{oops" }).config).toBe("sfJsonBad");
  });

  it("the unit picker lists units by name, and saving a conversion sends the numbers", async () => {
    renderWithIntl(<FeedbackProvider><SchemaForm table="commodity_unit_conversions" row={null} onClose={vi.fn()} onJson={vi.fn()} /></FeedbackProvider>);
    await userEvent.selectOptions(screen.getByLabelText("Crop"), "maize-id");
    await userEvent.selectOptions(screen.getByLabelText("Unit"), "bag_50kg");
    await userEvent.click(screen.getByLabelText("Kilograms in one unit"));
    await userEvent.paste("50");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(h.create.mock.calls[0]![0]).toEqual({ commodity_id: "maize-id", unit_code: "bag_50kg", country_iso2: "GH", kg_factor: 50 });
  });
});
