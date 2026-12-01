// @vitest-environment happy-dom
import { cleanup, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@/test/render";

vi.mock("@/i18n/navigation", () => ({ Link: ({ href, children, className }: { href: string; className?: string; children: React.ReactNode }) => <a href={href} className={className}>{children}</a> }));
const { ListingTile, photoSrcSet } = await import("./listing-tile");
const { PhotoGallery } = await import("./photo-gallery");

afterEach(cleanup);
const urls = (n: number) => ({ thumb: `https://img.example/${n}/thumb.webp`, medium: `https://img.example/${n}/medium.webp`, large: `https://img.example/${n}/large.webp` });

describe("listing tile", () => {
  it("lets the browser pick the right photo size", () => {
    expect(photoSrcSet(urls(1))).toBe("https://img.example/1/thumb.webp 320w, https://img.example/1/medium.webp 800w, https://img.example/1/large.webp 1600w");
    expect(photoSrcSet({ medium: "javascript:alert(1)" })).toBeUndefined();
  });
  it("shows price, title, quantity, seller and a status chip, linking to the listing", () => {
    renderWithIntl(<ListingTile href="/gh/marketplace/yam-1" title="White yam" photo={urls(1)} price="GHS 10.00" details={["30 kg available"]}
      seller={{ name: "Kofi Farms", verified: true }} chip="Low stock" verifiedLabel="Verified seller" noPhotoLabel="No photo" />);
    const link = screen.getByRole("link");
    expect(link.getAttribute("href")).toBe("/gh/marketplace/yam-1");
    for (const text of ["GHS 10.00", "White yam", "30 kg available", "Kofi Farms", "Low stock"]) expect(screen.getByText(text)).toBeTruthy();
    expect(screen.getByLabelText("Verified seller")).toBeTruthy();
  });
  it("has a tidy placeholder instead of an empty box when there's no photo", () => {
    renderWithIntl(<ListingTile href="/x" title="Maize" photo={null} price="GHS 5" details={[]} verifiedLabel="v" noPhotoLabel="No photo" />);
    expect(screen.getByText("No photo")).toBeTruthy();
    expect(document.querySelector("img")).toBeNull();
  });
  it("uses no gradients (flat design)", () => {
    const { container } = renderWithIntl(<ListingTile href="/x" title="Maize" photo={urls(1)} price="GHS 5" details={[]} verifiedLabel="v" noPhotoLabel="n" />);
    expect(container.innerHTML).not.toMatch(/gradient/);
  });
});

describe("photo gallery", () => {
  it("shows one photo whole, with a counter, arrows and thumbnails", async () => {
    renderWithIntl(<PhotoGallery title="White yam" photos={[{ id: "a", urls: urls(1) }, { id: "b", urls: urls(2) }, { id: "c", urls: urls(3) }]} />);
    const main = screen.getByAltText("Photo 1 of 3: White yam");
    expect(main.className).toContain("object-contain"); // never cropped
    expect(screen.getByText("1 / 3")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Next photo" }));
    expect(screen.getByAltText("Photo 2 of 3: White yam")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Show photo 3" }));
    expect(screen.getByAltText("Photo 3 of 3: White yam")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Next photo" })); // wraps around
    expect(screen.getByAltText("Photo 1 of 3: White yam")).toBeTruthy();
  });
  it("arrow keys move between photos", async () => {
    renderWithIntl(<PhotoGallery title="Yam" photos={[{ id: "a", urls: urls(1) }, { id: "b", urls: urls(2) }]} />);
    screen.getByRole("group", { name: "Photos of Yam" }).focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(screen.getByAltText("Photo 2 of 2: Yam")).toBeTruthy();
  });
  it("a single photo has no arrows or thumbnails; none shows a placeholder", () => {
    const { unmount } = renderWithIntl(<PhotoGallery title="Yam" photos={[{ id: "a", urls: urls(1) }]} />);
    expect(screen.queryByRole("button")).toBeNull();
    unmount();
    renderWithIntl(<PhotoGallery title="Yam" photos={[]} />);
    expect(screen.getByText("No photos yet")).toBeTruthy();
  });
});
