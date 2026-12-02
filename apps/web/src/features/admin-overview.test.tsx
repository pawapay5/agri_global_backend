// @vitest-environment happy-dom
import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@/test/render";

const h = vi.hoisted(() => ({
  role: "agronomist", stats: vi.fn(), statsData: undefined as unknown, models: vi.fn(), audit: vi.fn(), table: vi.fn(),
  summary: {
    country: "GH",
    tables: [
      { table: "crop_guides", published: 4, drafts: 1, awaitingSignOff: 2 },
      { table: "pest_diseases", published: 6, drafts: 0, awaitingSignOff: 0 },
      { table: "fertiliser_rules", published: 1, drafts: 2, awaitingSignOff: 2 },
    ],
    awaiting: [
      { table: "crop_guides", id: "g1", label: { en: "Maize growing guide" }, status: "published", updatedAt: "2026-11-30T09:00:00Z", version: 3 },
      { table: "fertiliser_rules", id: "f1", label: { en: "White maize" }, status: "draft", updatedAt: "2026-11-29T09:00:00Z", version: 1 },
    ],
  },
}));

vi.mock("nuqs", () => ({
  parseAsString: { withDefault: () => ({}) }, parseAsStringLiteral: () => ({ withDefault: () => ({}) }),
  useQueryStates: () => [{ days: "30", table: null, q: "" }, vi.fn()],
}));
vi.mock("@/i18n/navigation", () => ({ Link: (p: object) => <a {...p} /> }));
vi.mock("@/components/feedback/feedback", () => ({ useFeedback: () => ({}), useProblemMessage: () => () => "problem" }));
vi.mock("@/lib/api/queries", () => ({ useMe: () => ({ isPending: false, data: { role: h.role } }) }));
vi.mock("@/lib/api/admin", async (orig) => ({
  ...(await orig<object>()),
  useKnowledgeSummary: () => ({ data: h.summary, isPending: false, isError: false }),
  useAdminStats: (...a: unknown[]) => { h.stats(...a); return h.statsData ? { data: h.statsData, isPending: false, isError: false, isFetching: false } : { isPending: true, isError: false, isFetching: true }; },
  useModels: () => { h.models(); return { isPending: true }; },
  useAuditLog: () => { h.audit(); return { isPending: true }; },
  useAdminTable: (t: string) => { h.table(t); return { data: { pages: [{ data: [] }] }, isPending: false, hasNextPage: false }; },
  useTableMutations: () => ({ create: {}, update: {}, remove: {} }),
  useKnowledgeReview: () => ({ mutate: vi.fn(), isPending: false }),
  useRevisions: () => ({ data: [], isPending: false }),
}));

const { AdminOverview } = await import("./admin-prices");
const { CatalogueEditor } = await import("./admin-catalogue");
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("the overview for each staff role", () => {
  it("an agronomist sees what waits for their sign-off, not the platform totals they aren't allowed", () => {
    h.role = "agronomist";
    renderWithIntl(<AdminOverview />);
    expect(screen.getByText(/for GH, and what waits for your sign-off/)).toBeTruthy();
    expect(screen.getAllByText("2 to sign off")).toHaveLength(2);
    expect(screen.getByText("4 published · 1 drafts")).toBeTruthy();
    expect(screen.getByText("Maize growing guide").getAttribute("href")).toBe("/admin/catalogue?table=crop_guides");
    expect(screen.getByText("Published, not signed off")).toBeTruthy();
    expect(screen.queryByText(/overview totals couldn't load/)).toBeNull();
    expect(h.stats).not.toHaveBeenCalled();
    expect(h.audit).not.toHaveBeenCalled();
  });

  it("an org admin gets the totals but doesn't ask for the admin-only pipelines and audit log", () => {
    h.role = "org_admin";
    renderWithIntl(<AdminOverview />);
    expect(h.stats).toHaveBeenCalled();
    expect(h.models).not.toHaveBeenCalled();
    expect(h.audit).not.toHaveBeenCalled();
  });

  it("an admin gets everything", () => {
    h.role = "admin";
    renderWithIntl(<AdminOverview />);
    expect(h.stats).toHaveBeenCalled();
    expect(h.models).toHaveBeenCalled();
    expect(h.audit).toHaveBeenCalled();
  });

  it("an enumerator gets their two price screens", () => {
    h.role = "enumerator";
    renderWithIntl(<AdminOverview />);
    expect(screen.getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["/admin/prices/review", "/admin/prices/import"]);
    expect(h.stats).not.toHaveBeenCalled();
  });
});

describe("the catalogue for an agronomist", () => {
  it("opens on crop guides and only offers the knowledge tables", () => {
    h.role = "agronomist";
    renderWithIntl(<CatalogueEditor />);
    expect(h.table).toHaveBeenCalledWith("crop_guides");
    expect(h.table).not.toHaveBeenCalledWith("commodities", expect.anything());
    const picker = document.querySelector("select")!;
    expect([...picker.options].map((o) => o.value)).toEqual(["crop_guides", "pest_diseases", "fertiliser_rules"]);
  });
});

const statsWith = (queues: Record<string, number | null>) => ({
  days: 30, country: null, generatedAt: "2026-12-02T09:00:00Z", queues,
  users: { total: 0, newInPeriod: 0, byRole: [] }, signups: [], prices: [], orders: { byStatus: [], perDay: [] }, forecastConfidence: [],
});
const ZERO = { pricesPending: 0, pricesFlagged: 0, sellerApplications: 0, buyerApplications: 0, moderationOpen: 0, disputesOpen: 0, payoutsPending: 0, payoutsFailed: 0, knowledgeSignOff: 0 };

describe("the admin's queues", () => {
  afterEach(() => { h.statsData = undefined; });
  it("say 'all caught up' once instead of a row of empty tiles", () => {
    h.role = "admin"; h.statsData = statsWith(ZERO);
    renderWithIntl(<AdminOverview />);
    expect(screen.getByText("All caught up")).toBeTruthy();
    expect(screen.queryByText("Nothing waiting")).toBeNull();
    expect(screen.getByText("Buyer approvals").getAttribute("href")).toBe("/admin/buyers");
  });
  it("give a tile only to queues with work, and list the clear ones", () => {
    h.role = "admin"; h.statsData = statsWith({ ...ZERO, pricesFlagged: 3, knowledgeSignOff: 5, payoutsFailed: 1 });
    renderWithIntl(<AdminOverview />);
    expect(screen.queryByText("All caught up")).toBeNull();
    const tiles = [...document.querySelectorAll("section a")].filter((a) => a.querySelector("p, div")).map((a) => a.getAttribute("href"));
    expect(tiles).toEqual(["/admin/prices/review?status=flagged", "/admin/catalogue?table=crop_guides", "/admin/payouts?status=failed"]);
    expect(screen.getByText(/Nothing waiting in:/)).toBeTruthy();
  });
  it("leave admin-only queues out for an org admin", () => {
    h.role = "org_admin"; h.statsData = statsWith({ ...ZERO, buyerApplications: null, moderationOpen: null, disputesOpen: null, payoutsPending: null, payoutsFailed: null, knowledgeSignOff: null });
    renderWithIntl(<AdminOverview />);
    expect(screen.queryByText("Buyer approvals")).toBeNull();
    expect(screen.queryByText("Disputes")).toBeNull();
  });
});
