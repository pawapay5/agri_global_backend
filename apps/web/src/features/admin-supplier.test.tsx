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
vi.mock("@/lib/api/queries", () => ({ useRegions: () => ({ data: [{ id: "bono-id", name: { en: "Bono East" } }] }) }));

const { SupplierForm, supplierBody, supplierDraft, validateSupplier } = await import("./admin-supplier");
afterEach(() => { cleanup(); vi.clearAllMocks(); Object.defineProperty(window, "isSecureContext", { value: false, configurable: true }); });

describe("input suppliers", () => {
  it("need a name and at least one thing they sell; contacts and location must be real", () => {
    const d = supplierDraft(null, "GH");
    expect(validateSupplier(d)).toEqual({ name: "spNameRequired", categories: "spCategoryRequired" });
    expect(validateSupplier({ ...d, name: "Techiman Agro", categories: ["seed"], lat: "7.58", lng: "", phone: "call me", website: "techiman.com" }))
      .toEqual({ location: "spLocationBad", phone: "spPhoneBad", website: "pgUrlBad" });
    expect(validateSupplier({ ...d, name: "Techiman Agro", categories: ["seed"], lat: "7.5833", lng: "-1.9333", phone: "+233 24 123 4567", website: "https://techiman-agro.com" })).toEqual({});
  });

  it("save with the map point as lat/lng and keep translations the form doesn't show", () => {
    const row = { id: "s1", country_iso2: "GH", name: "Techiman Agro", categories: ["seed"], description: { tw: "Twi" }, region_id: null,
      lat: 7.583312345, lng: -1.933398765, phone: null, whatsapp: null, website: null, verified: false, status: "draft" };
    const d = supplierDraft(row, "GH");
    expect(d.lat).toBe("7.583312");
    expect(supplierBody({ ...d, descEn: "Seed and fertiliser", verified: true, status: "published" })).toEqual({
      country_iso2: "GH", name: "Techiman Agro", categories: ["seed"], description: { tw: "Twi", en: "Seed and fertiliser" }, region_id: null,
      lat: 7.583312, lng: -1.933399, phone: null, whatsapp: null, website: null, verified: true, status: "published",
    });
    expect(supplierBody({ ...d, lat: "", lng: "" })).toMatchObject({ lat: null, lng: null });
  });
});

describe("supplier form", () => {
  it("saves a supplier with what they sell and where they are", async () => {
    renderWithIntl(<FeedbackProvider><SupplierForm row={null} onClose={vi.fn()} onJson={vi.fn()} /></FeedbackProvider>);
    await userEvent.click(screen.getByLabelText("Business name"));
    await userEvent.paste("Techiman Agro Inputs");
    await userEvent.click(screen.getByLabelText("Seed"));
    await userEvent.click(screen.getByLabelText("Fertiliser"));
    await userEvent.click(screen.getByLabelText("Latitude"));
    await userEvent.paste("7.5833");
    await userEvent.click(screen.getByLabelText("Longitude"));
    await userEvent.paste("-1.9333");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(h.create.mock.calls[0]![0]).toMatchObject({ name: "Techiman Agro Inputs", categories: ["seed", "fertiliser"], lat: 7.5833, lng: -1.9333, status: "draft", verified: false });
  });

  it("offers 'Use my current location' only where the browser allows it (https)", () => {
    const { unmount } = renderWithIntl(<FeedbackProvider><SupplierForm row={null} onClose={vi.fn()} onJson={vi.fn()} /></FeedbackProvider>);
    expect(screen.queryByRole("button", { name: "Use my current location" })).toBeNull();
    unmount();
    Object.defineProperty(window, "isSecureContext", { value: true, configurable: true });
    Object.defineProperty(navigator, "geolocation", { value: { getCurrentPosition: vi.fn() }, configurable: true });
    renderWithIntl(<FeedbackProvider><SupplierForm row={null} onClose={vi.fn()} onJson={vi.fn()} /></FeedbackProvider>);
    expect(screen.getByRole("button", { name: "Use my current location" })).toBeTruthy();
  });
});
