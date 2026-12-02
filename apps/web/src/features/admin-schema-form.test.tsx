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

const TABLES = ["help_articles", "commodity_categories", "commodities", "varieties", "units", "commodity_unit_conversions", "markets", "regions", "data_sources", "crop_calendars", "holidays", "fertiliser_products",
  "commission_rules", "notification_templates", "success_stories", "app_config", "export_requirements", "plans"] as const;

describe("forms for the reference and content tables", () => {
  it("cover every table, with every label and description written in English and French", () => {
    for (const t of TABLES) {
      expect(SCHEMAS[t], t).toBeTruthy();
      for (const m of [en.adm, fr.adm] as Record<string, string>[]) {
        for (const k of [`sfNew_${t}`, `sfEdit_${t}`, `sfIntro_${t}`]) expect(m[k], k).toBeTruthy();
        for (const s of SCHEMAS[t]!) if (!["country", "geo", "published"].includes(s.kind)) expect(m[`sf_${t}_${s.key}`] ?? m[`sf_${s.key}`], `sf_${s.key}`).toBeTruthy();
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

describe("forms for marketplace, messaging, settings and plans", () => {
  it("a commission rule keeps its rate in range and its cap above the minimum fee", () => {
    const specs = SCHEMAS.commission_rules!;
    const d = draftFor(specs, null, "GH");
    expect(d.min_fee).toBe("0");
    expect(validate(specs, { ...d, rate_pct: "60", min_fee: "5", max_fee: "2" })).toEqual({ rate_pct: "sfNumberBad", max_fee: "sfBelowMinimum" });
    expect(bodyFor(specs, { ...d, rate_pct: "5", max_fee: "" }, null)).toEqual({ country_iso2: "GH", category_id: null, listing_type: null, rate_pct: 5, min_fee: 0, max_fee: null, active: true });
  });

  it("a message template needs a dotted key, a language code and a message", () => {
    const specs = SCHEMAS.notification_templates!;
    const d = { ...draftFor(specs, null, "GH"), key: "Price Alert", channel: "sms", locale: "english", body: "" };
    expect(validate(specs, d)).toEqual({ key: "sfKeyBad", locale: "sfLocaleBad", body: "sfRequired" });
    expect(validate(specs, { ...d, key: "price_alert.triggered", locale: "en-GH", body: "{{commodity}} is now {{price}}" })).toEqual({});
  });

  it("a setting accepts any JSON value but not an empty one", () => {
    const specs = SCHEMAS.app_config!;
    const d = { ...draftFor(specs, null, "GH"), key: "min_app_version.android" };
    expect(draftFor(specs, null, "GH").value).toBe("");
    expect(validate(specs, d)).toEqual({ value: "sfRequired" });
    expect(bodyFor(specs, { ...d, value: "5" }, null).value).toBe(5);
    expect(bodyFor(specs, { ...d, value: "\"on\"" }, null).value).toBe("on");
    const row = { id: "a1", country_iso2: null, key: "flag.marketplace", value: false };
    expect(bodyFor(specs, draftFor(specs, row, "GH"), row).value).toBe(false);
  });

  it("an export requirement checks its destination code", () => {
    const specs = SCHEMAS.export_requirements!;
    const d = { ...draftFor(specs, null, "GH"), destination: "Europe", code: "phyto", title: { en: "Phytosanitary certificate", fr: "" } };
    expect(validate(specs, d)).toEqual({ destination: "sfDestinationBad" });
    expect(bodyFor(specs, { ...d, destination: "EU" }, null)).toMatchObject({ destination: "EU", commodity_id: null, mandatory: true, sort_order: 0 });
  });

  it("plan prices round-trip as amounts per currency and are checked", () => {
    const specs = SCHEMAS.plans!;
    const row = { code: "premium", name: { en: "Premium" }, prices: { GHS: { monthly: "25.00", yearly: "250.00" } }, entitlements: { alerts_max: 50 }, provider_ids: {}, sort_order: 1, active: true };
    const d = draftFor(specs, row, "GH");
    expect(d.prices).toEqual([{ currency: "GHS", monthly: "25.00", yearly: "250.00" }]);
    const withUsd = { ...d, prices: [...(d.prices as never[]), { currency: "USD", monthly: "3", yearly: "" }] };
    expect(bodyFor(specs, withUsd, row).prices).toEqual({ GHS: { monthly: "25.00", yearly: "250.00" }, USD: { monthly: "3.00" } });
    expect(validate(specs, { ...d, prices: [{ currency: "GHS", monthly: "", yearly: "" }] }).prices).toBe("sfPricesBad");
    expect(validate(specs, { ...d, prices: [{ currency: "GHS", monthly: "1", yearly: "" }, { currency: "GHS", monthly: "2", yearly: "" }] }).prices).toBe("sfPricesBad");
  });

  it("a plan is edited by its code, with prices added in the form", async () => {
    const row = { code: "premium", name: { en: "Premium" }, prices: {}, entitlements: {}, provider_ids: {}, sort_order: 1, active: true };
    renderWithIntl(<FeedbackProvider><SchemaForm table="plans" row={row} onClose={vi.fn()} onJson={vi.fn()} /></FeedbackProvider>);
    expect((screen.getByLabelText("Code") as HTMLSelectElement).disabled).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: "Add a currency" }));
    await userEvent.click(screen.getByLabelText("Currency"));
    await userEvent.paste("ghs");
    await userEvent.click(screen.getByLabelText("Monthly"));
    await userEvent.paste("25");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(h.update.mock.calls[0]![0]).toMatchObject({ id: "premium", body: { prices: { GHS: { monthly: "25.00" } } } });
  });

  it("a template's message is a large box with its own label", () => {
    renderWithIntl(<FeedbackProvider><SchemaForm table="notification_templates" row={null} onClose={vi.fn()} onJson={vi.fn()} /></FeedbackProvider>);
    expect(screen.getByLabelText("Message").tagName).toBe("TEXTAREA");
  });
});
