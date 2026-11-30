// @vitest-environment happy-dom
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@/test/render";

const LOADED_AT = Date.parse("2026-11-30T09:00:00Z");
const h = vi.hoisted(() => ({
  confirm: vi.fn<(o: { title: string; description?: string }) => Promise<boolean>>(async () => true),
  success: vi.fn(), error: vi.fn(),
  mutate: vi.fn(),
  filters: { status: "flagged", country: null as string | null },
  items: [] as unknown[],
  hasNextPage: false,
}));

vi.mock("nuqs", () => ({
  parseAsString: {}, parseAsStringLiteral: () => ({ withDefault: () => ({}) }),
  useQueryStates: () => [h.filters, vi.fn()],
}));
vi.mock("@/i18n/navigation", () => ({ Link: (p: object) => <a {...p} /> }));
vi.mock("@/components/feedback/feedback", () => ({
  useFeedback: () => ({ confirm: h.confirm, success: h.success, error: h.error }),
  useProblemMessage: () => () => "problem",
}));
vi.mock("@/lib/api/admin", async (orig) => ({
  ...(await orig<object>()),
  useCountries: () => ({ data: [{ iso2: "GH", name: { en: "Ghana" } }] }),
  useReviewQueue: () => ({ data: { pages: [{ data: h.items }] }, isPending: false, isFetching: false, hasNextPage: h.hasNextPage, dataUpdatedAt: LOADED_AT, fetchNextPage: vi.fn() }),
  useReviewPrice: () => ({ mutate: vi.fn(), isPending: false }),
  useApproveAll: () => ({ mutate: h.mutate, isPending: false }),
}));

const { PriceReview } = await import("./admin-prices");

const item = (n: number) => ({
  id: `id-${n}`, observedAt: "2026-11-20T00:00:00Z", source: "admin_csv", status: "flagged", flags: ["outlier"], outlierScore: 4.2,
  commodityName: { en: "Maize" }, marketName: { en: `Market ${n}` }, seriesMedianPerKg: "4.2000",
  value: { display: { amount: "9.00", currency: "GHS", unit: "kg" } },
});

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  h.filters = { status: "flagged", country: null }; h.items = [item(1), item(2), item(3)]; h.hasNextPage = false;
  h.confirm.mockResolvedValue(true);
});

describe("Price review: approve all", () => {
  it("asks first, then approves the queue as it was when loaded", async () => {
    renderWithIntl(<PriceReview />);
    await userEvent.click(screen.getByRole("button", { name: "Approve all" }));
    expect(h.confirm.mock.calls[0]![0].title).toBe("Approve all 3 flagged prices?");
    expect(h.confirm.mock.calls[0]![0].description).toContain("(All countries)");
    await waitFor(() => expect(h.mutate).toHaveBeenCalledTimes(1));
    expect(h.mutate.mock.calls[0]![0]).toEqual({ status: "flagged", before: "2026-11-30T09:00:00.000Z" });
  });
  it("sends nothing when the reviewer cancels", async () => {
    h.confirm.mockResolvedValue(false);
    renderWithIntl(<PriceReview />);
    await userEvent.click(screen.getByRole("button", { name: "Approve all" }));
    await waitFor(() => expect(h.confirm).toHaveBeenCalled());
    expect(h.mutate).not.toHaveBeenCalled();
  });
  it("keeps the country filter and says more are waiting than are shown", async () => {
    h.filters = { status: "pending", country: "GH" }; h.hasNextPage = true;
    renderWithIntl(<PriceReview />);
    await userEvent.click(screen.getByRole("button", { name: "Approve all" }));
    expect(h.confirm.mock.calls[0]![0].title).toBe("Approve all 3+ pending prices?");
    expect(h.confirm.mock.calls[0]![0].description).toContain("(Ghana)");
    await waitFor(() => expect(h.mutate.mock.calls[0]![0]).toMatchObject({ status: "pending", country: "GH" }));
  });
  it("tells the reviewer to continue when a batch leaves some waiting", async () => {
    h.mutate.mockImplementation((_b: unknown, o: { onSuccess: (r: object) => void }) => o.onSuccess({ approved: 5000, remaining: 120 }));
    renderWithIntl(<PriceReview />);
    await userEvent.click(screen.getByRole("button", { name: "Approve all" }));
    await waitFor(() => expect(h.success).toHaveBeenCalledWith("5,000 approved. 120 are still waiting; select Approve all again to continue."));
  });
  it("isn't offered when nothing is waiting", () => {
    h.items = [];
    renderWithIntl(<PriceReview />);
    expect(screen.queryByRole("button", { name: "Approve all" })).toBeNull();
    expect(screen.getByText("Nothing waiting")).toBeTruthy();
  });
});
