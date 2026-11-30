import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const MOCK_AT =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIwMDAwMDAwMC0wMDAwLTQwMDAtODAwMC0wMDAwMDAwMDAwMDEiLCJyb2xlIjoiZmFybWVyIiwiY291bnRyeSI6IkdIIiwiaXNzIjoiYWdyaXByaWNlIiwiZXhwIjo0MTAyNDQ0ODAwfQ.mock-signature";
const ID = "497f6eca-6276-4993-bfeb-53cbbbba6f08";

async function signIn(page: Page) {
  const url = new URL(test.info().project.use.baseURL!);
  await page.context().addCookies([
    { name: "ap_at", value: MOCK_AT, domain: url.hostname, path: "/", httpOnly: true, sameSite: "Lax" },
    { name: "ap_rt", value: "mock-refresh-token", domain: url.hostname, path: "/", httpOnly: true, sameSite: "Lax" },
  ]);
  await page.route("**/api/v1/marketplace/seller-profile", (r) => r.request().method() === "GET"
    ? r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(VERIFIED_SELLER) }) : r.fallback());
}

const VERIFIED_SELLER = { userId: "00000000-0000-4000-8000-000000000001", displayName: "Kofi Farms", bio: null, country: "GH", regionId: null, verified: true,
  kycStatus: "verified", kycSubmittedAt: "2026-11-01T09:00:00Z", kycRejectionReason: null, rating: 4.6, ratingCount: 12, responseTimeMins: 30, deliverySettings: {}, activeListings: 3 };

async function axe(page: Page) {
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  return r.violations.filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.id}: ${v.help} → ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`);
}

function watch(page: Page) {
  const failed: string[] = [], errors: string[] = [];
  page.on("response", (r) => { if (r.url().includes("/api/") && r.status() >= 400) failed.push(`${r.status()} ${new URL(r.url()).pathname}`); });
  page.on("pageerror", (e) => errors.push(e.message));
  return { failed, errors };
}

const PAGES: [string, RegExp | string][] = [
  ["/en/app/marketplace", "Marketplace"],
  [`/en/app/marketplace/${ID}`, /./],
  ["/en/app/marketplace/saved", "Saved listings"],
  ["/en/app/marketplace/cart", "Cart"],
  ["/en/app/marketplace/orders", "Orders"],
  [`/en/app/marketplace/orders/${ID}`, /^Order #/],
  ["/en/app/marketplace/offers", "Offers"],
  [`/en/app/disputes/${ID}`, "Dispute"],
  ["/en/app/messages", "Messages"],
  [`/en/app/messages/${ID}`, /./],
  ["/en/app/sell", /./],
  ["/en/app/sell/profile", /./],
  ["/en/app/sell/listings", "Listings"],
  ["/en/app/sell/listings/new", "New listing"],
  ["/en/app/sell/offers", "Offers"],
  ["/en/app/sell/orders", "Orders"],
  ["/en/app/sell/wallet", "Wallet"],
  ["/en/app/sell/analytics", "Analytics"],
];

for (const [path, heading] of PAGES) {
  test(`${path} renders from the API and is axe-clean`, async ({ page }) => {
    const w = watch(page);
    await signIn(page);
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    await expect(page.getByRole("main")).toBeVisible({ timeout: 20_000 });
    if (typeof heading === "string" || heading.source !== ".") {
      await expect(page.getByRole("heading", { level: 1, name: heading }).first()).toBeVisible({ timeout: 20_000 });
    }
    expect(await axe(page)).toEqual([]);
    expect(w.failed, "API calls that failed").toEqual([]);
    expect(w.errors, "page errors").toEqual([]);
  });
}

test("phone: the More menu reaches the marketplace", async ({ page }) => {
  test.skip(test.info().project.name !== "mobile", "phone layout only");
  await signIn(page);
  await page.goto("/en/app");
  await page.getByLabel("Menu").click();
  await page.getByRole("link", { name: "Marketplace" }).click();
  await expect(page).toHaveURL(/\/en\/app\/marketplace$/);
});

test("listing: quantity outside the allowed range can't be added to the cart", async ({ page }) => {
  await signIn(page);
  await page.route(`**/api/v1/marketplace/listings/${ID}`, (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
    id: ID, sellerId: "11111111-1111-4111-8111-111111111111", seller: { displayName: "Kofi Farms", verified: true }, type: "product", title: "Fresh tomatoes",
    pricePerUnit: "12.50", currency: "GHS", unit: "kg", quantity: "300", minOrderQty: "10", status: "active", photos: [], favourite: false, createdAt: "2026-11-01T00:00:00Z",
  }) }));
  await page.goto(`/en/app/marketplace/${ID}`);
  const qty = page.getByLabel(/^Quantity/);
  await expect(qty).toBeVisible({ timeout: 20_000 });
  await qty.fill("5");
  await expect(page.getByText(/^Enter between/)).toBeVisible();
  await qty.fill("999999999");
  await expect(page.getByText(/^Enter between/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Add to cart" })).toBeDisabled();
});

test("new listing: validation blocks an empty form and focuses the first problem", async ({ page }) => {
  await signIn(page);
  await page.goto("/en/app/sell/listings/new");
  await page.getByRole("button", { name: "Save as draft" }).click();
  await expect(page.getByLabel("Title")).toBeFocused();
  await expect(page.getByText("Required.").first()).toBeVisible();
});

test("buyers apply to sell: the application shows instead of the seller centre, and listings wait for approval", async ({ page }) => {
  await signIn(page);
  const profile = { userId: "00000000-0000-4000-8000-000000000001", displayName: "Ama's Farm", country: "GH", regionId: null, verified: false, kycStatus: "rejected",
    kycSubmittedAt: "2026-11-20T09:00:00Z", kycRejectionReason: "The ID photo is blurred.", rating: null, ratingCount: 0, responseTimeMins: null, activeListings: 0 };
  await page.route("**/api/v1/marketplace/seller-profile", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(profile) }));
  await page.goto("/en/app/sell");
  await expect(page.getByRole("heading", { level: 1, name: "Become a seller" })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("The ID photo is blurred.")).toBeVisible();
  await expect(page.getByLabel("Photo of your ID document")).toBeVisible();
  await page.getByRole("button", { name: "Submit again" }).click();
  await expect(page.getByText("Add your ID number, a photo of your ID and a selfie.")).toBeVisible();
  expect(await axe(page)).toEqual([]);
  await page.goto("/en/app/sell/listings/new");
  await expect(page.getByText("Available once you're an approved seller")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("link", { name: "Become a seller" }).last()).toBeVisible();
  expect(await axe(page)).toEqual([]);
});

const ME = "00000000-0000-4000-8000-000000000001";
const OTHER = "11111111-1111-4111-8111-111111111111";
const json = (body: unknown, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });

test("overseas buyer: sees export terms and the seller's track record, and requests a CIF quote", async ({ page }) => {
  await signIn(page);
  await page.route(`**/api/v1/marketplace/listings/${ID}`, (r) => r.fulfill(json({
    id: ID, sellerId: OTHER, seller: { displayName: "Kofi Farms", verified: true }, type: "product", title: "Shea nuts, grade A", pricePerUnit: "9.50", currency: "GHS", unit: "kg",
    quantity: "20000", minOrderQty: "10", status: "active", photos: [], favourite: false, createdAt: "2026-11-01T00:00:00Z",
    export: { terms: ["FOB", "CIF"], port: "Tema", documents: ["phytosanitary", "certificate_of_origin"], minQuantity: "1000" },
  })));
  await page.route(`**/api/v1/marketplace/sellers/${OTHER}`, (r) => r.fulfill(json({ userId: OTHER, displayName: "Kofi Farms", verified: true, ratingCount: 0,
    trust: { completedOrders: 18, exportOrdersCompleted: 4, disputeRatePct: 5, memberSince: "2025-03-01" } })));
  let body: Record<string, unknown> | null = null;
  await page.route(`**/api/v1/marketplace/listings/${ID}/offers`, async (r) => { body = r.request().postDataJSON(); await r.fulfill(json({ id: OTHER, status: "open" }, 201)); });
  await page.goto(`/en/app/marketplace/${ID}`);
  await expect(page.getByRole("heading", { name: "Export" })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("4 completed exports")).toBeVisible();
  await expect(page.getByText("Disputes: 5% of orders")).toBeVisible();
  await page.getByLabel("Trade terms", { exact: true }).selectOption("CIF");
  await page.getByRole("button", { name: "Send quote request" }).click();
  await expect(page.getByText("Choose the destination so the seller can quote freight.")).toBeVisible();
  expect(body).toBeNull();
  await page.locator("#q-destinationCountry").selectOption("NL");
  await page.getByLabel("Destination port or city (optional)").fill("Rotterdam");
  await page.getByLabel("Export quantity (kg)").fill("5000");
  await page.getByRole("button", { name: "Send quote request" }).click();
  await expect.poll(() => body).toMatchObject({ incoterm: "CIF", destinationCountry: "NL", destinationPort: "Rotterdam", quantity: "5000" });
  expect(await axe(page)).toEqual([]);
});

test("export order: the seller adds tracking and sees who the buyer is; the buyer will see it", async ({ page }) => {
  await signIn(page);
  const order = { id: ID, checkoutId: ID, buyerId: OTHER, sellerId: ME, status: "accepted", currency: "GHS", subtotal: "47500.00", deliveryFee: "6200.00", total: "53700.00",
    paymentMethod: "card", deliveryOption: "export", allowedActions: ["ship", "cancel"], items: [], events: [], disputeId: null, createdAt: "2026-11-20T10:00:00Z",
    trade: { type: "export", incoterm: "CIF", destinationCountry: "NL", destinationPort: "Rotterdam" }, shipment: null, documents: [], updates: [],
    buyer: { name: "Pieter de Vries", country: "NL", memberSince: "2026-06-01", completedOrders: 2, business: { company: "Rotterdam Foods BV", country: "NL" } }, seller: null };
  await page.route(`**/api/v1/marketplace/orders/${ID}`, (r) => r.fulfill(json(order)));
  let shipment: Record<string, unknown> | null = null;
  await page.route(`**/api/v1/marketplace/orders/${ID}/shipment`, async (r) => { shipment = r.request().postDataJSON(); await r.fulfill({ status: 204 }); });
  await page.goto(`/en/app/marketplace/orders/${ID}`);
  await expect(page.getByText("International order")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Ships to Netherlands, Rotterdam")).toBeVisible();
  await expect(page.getByText("Verified business: Rotterdam Foods BV, Netherlands")).toBeVisible();
  await page.getByRole("button", { name: "Save shipment details" }).click();
  await expect(page.locator("#sh-carrier")).toBeFocused();
  await page.locator("#sh-carrier").fill("Maersk");
  await page.locator("#sh-trackingNumber").fill("MSKU1234567");
  await page.locator("#sh-departedAt").fill("2026-12-01");
  await page.locator("#sh-eta").fill("2026-12-20");
  await page.getByRole("button", { name: "Save shipment details" }).click();
  await expect.poll(() => shipment).toMatchObject({ mode: "sea", carrier: "Maersk", trackingNumber: "MSKU1234567", eta: "2026-12-20" });
  await expect(page.getByRole("heading", { name: "Documents" })).toBeVisible();
  expect(await axe(page)).toEqual([]);
});

test("business verification: required fields and the certificate are checked before sending", async ({ page }) => {
  await signIn(page);
  await page.route("**/api/v1/marketplace/buyer-verification", (r) => r.request().method() === "GET" ? r.fulfill(json({ status: "none" })) : r.fallback());
  await page.goto("/en/app/settings/business");
  await expect(page.getByRole("heading", { level: 1, name: "Business verification" })).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "Send for checking" }).click();
  await expect(page.locator("#bv-companyName")).toBeFocused();
  await expect(page.getByText("Choose a file.")).toBeVisible();
  expect(await axe(page)).toEqual([]);
});

test("checkout: an overseas buyer sees the total in their own currency, labelled indicative", async ({ page }) => {
  await signIn(page);
  await page.route("**/api/v1/me", (r) => r.fulfill(json({ id: ME, role: "consumer", country: "GH", residenceCountry: "NL", emailVerified: true, phoneVerified: false, totpEnabled: false, createdAt: "2026-06-01T00:00:00Z" })));
  await page.route("**/api/v1/fx/rates?*", (r) => r.fulfill(json({ base: "GHS", source: "open.er-api.com (daily)", rates: [
    { currency: "EUR", rate: "0.0727", asOf: new Date().toISOString().slice(0, 10) }, { currency: "USD", rate: "0.08", asOf: new Date().toISOString().slice(0, 10) }] })));
  await page.route("**/api/v1/marketplace/cart", (r) => r.fulfill(json({ problems: [], groups: [{ sellerId: OTHER, sellerName: "Kofi Farms", currency: "GHS", subtotal: "47500.00",
    deliveryOptions: [{ option: "pickup", fee: "0", days: 0 }], items: [{ listingId: ID, title: "Shea nuts, grade A", quantity: "5000", unit: "kg", pricePerUnit: "9.50", lineTotal: "47500.00" }] }] })));
  await page.goto("/en/app/marketplace/cart");
  await expect(page.getByLabel("Show the total in")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByLabel("Show the total in")).toHaveValue("EUR");
  await expect(page.getByText(/^≈ EUR\s*3,453\.25$/)).toBeVisible(); // 47,500 GHS × 0.0727
  await expect(page.getByText(/Indicative: 1 GHS ≈ 0\.07270 EUR/)).toBeVisible();
  await page.getByLabel("Show the total in").selectOption("USD");
  await expect(page.getByText(/^≈ USD\s*3,800\.00$/)).toBeVisible(); // 47,500 GHS × 0.08
  expect(await axe(page)).toEqual([]);
});

test("order tracking: full history in one timeline, and a read-only link to share", async ({ page }) => {
  await signIn(page);
  let order: Record<string, unknown> = { id: ID, checkoutId: ID, buyerId: ME, sellerId: OTHER, status: "in_transit", currency: "GHS", subtotal: "47500.00", deliveryFee: "6200.00", total: "53700.00",
    paymentMethod: "card", deliveryOption: "export", allowedActions: [], items: [], disputeId: null, createdAt: "2026-11-20T10:00:00Z",
    events: [{ from: null, to: "pending_payment", actor: "buyer", at: "2026-11-20T10:00:00Z" }, { from: "accepted", to: "in_transit", actor: "seller", at: "2026-12-01T09:00:00Z" }],
    updates: [{ kind: "shipment", body: { carrier: "Maersk", trackingNumber: "MSKU1234567", eta: "2026-12-20" }, actor: "seller", at: "2026-12-01T08:00:00Z" },
              { kind: "shipment", body: { carrier: "Maersk", trackingNumber: "MSKU1234567", eta: "2026-12-24" }, actor: "seller", at: "2026-12-10T08:00:00Z" }],
    trade: { type: "export", incoterm: "CIF", destinationCountry: "NL", destinationPort: "Rotterdam" }, trackingPath: null,
    shipment: { mode: "sea", carrier: "Maersk", trackingNumber: "MSKU1234567", trackingUrl: null, departedAt: "2026-12-01", eta: "2026-12-24", updatedAt: "2026-12-10T08:00:00Z" },
    documents: [], buyer: null, seller: { displayName: "Kofi Farms", verified: true } };
  await page.route(`**/api/v1/marketplace/orders/${ID}`, (r) => r.fulfill(json(order)));
  await page.route(`**/api/v1/marketplace/orders/${ID}/tracking-link`, async (r) => {
    order = { ...order, trackingPath: "/track/Xk3mP9qL2vR7tY5wZ8aB1cD4" };
    await r.fulfill(json({ token: "Xk3mP9qL2vR7tY5wZ8aB1cD4", path: "/track/Xk3mP9qL2vR7tY5wZ8aB1cD4" }));
  });
  await page.goto(`/en/app/marketplace/orders/${ID}`);
  await expect(page.getByText(/^Expected (20 Dec|Dec 20),? 2026$/)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/^Expected (24 Dec|Dec 24),? 2026$/)).toBeVisible();
  await page.getByRole("button", { name: "Create a tracking link" }).click();
  await expect(page.getByLabel("Share tracking")).toHaveValue(/\/en\/track\/Xk3mP9qL2vR7tY5wZ8aB1cD4$/);
  expect(await axe(page)).toEqual([]);
});

test("shared tracking page: works without signing in and isn't indexed", async ({ page }) => {
  await page.goto("/en/track/Xk3mP9qL2vR7tY5wZ8aB1cD4");
  await expect(page.getByText(/^Order ABCDEF12$/)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("heading", { name: "Progress" })).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  expect(await axe(page)).toEqual([]);
  await page.goto("/en/track/not-a-token");
  await expect(page.getByRole("heading", { name: "This tracking link isn't available" })).toBeVisible();
});

test("new applicant: 'no seller profile yet' is fetched once, not again by every part of the page", async ({ page }) => {
  await signIn(page);
  let calls = 0;
  await page.route("**/api/v1/marketplace/seller-profile", (r) => { calls++; return r.fulfill({ status: 404, contentType: "application/problem+json", body: JSON.stringify({ code: "seller_profile_not_found", status: 404 }) }); });
  await page.goto("/en/app/sell");
  await expect(page.getByRole("heading", { level: 1, name: "Become a seller" })).toBeVisible({ timeout: 20_000 });
  await page.getByLabel("Shop name").focus().catch(() => undefined);
  await page.waitForTimeout(1500);
  expect(calls).toBeLessThanOrEqual(2);
  await expect(page.getByText("We couldn't load your seller details")).toHaveCount(0);
});
