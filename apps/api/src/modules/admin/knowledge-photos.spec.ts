import { describe, expect, it, vi } from "vitest";
import { KnowledgePhotosService, MAX_PEST_PHOTOS } from "./knowledge-photos";

const admin = { id: "a1", role: "admin", country: "GH" } as never;
const agronomist = { id: "g1", role: "agronomist", country: "GH" } as never;
const file = { size: 1000, buffer: Buffer.from("x"), mimetype: "image/jpeg" } as never;
const variants = { thumb: "k/t.webp", medium: "k/m.webp", large: "k/l.webp" };

function setup(row: { photos: unknown[]; country_iso2: string | null } | null) {
  const sql = {
    one: vi.fn(async (q: string, args: unknown[]) => {
      if (q.startsWith("SELECT")) return row;
      if (q.includes("photos || ")) return { photos: [...row!.photos, ...JSON.parse(String(args[1]))] };
      return { photos: row!.photos.filter((_, i) => i !== args[1]) };
    }),
  };
  const media = { processImage: vi.fn(async () => ({ variants, width: 800, height: 600, sha256: "h" })), urls: (v: Record<string, string>) => Object.fromEntries(Object.entries(v).map(([k, x]) => [k, `https://img/${x}`])), removeVariants: vi.fn(async () => undefined) };
  const audit = { record: vi.fn() };
  return { svc: new KnowledgePhotosService(sql as never, media as never, audit as never), sql, media, audit };
}

describe("pest and disease photos (admin)", () => {
  it("adds a photo with its caption and credit, and returns the entry's photos", async () => {
    const { svc, audit } = setup({ photos: [], country_iso2: "GH" });
    const r = await svc.add(admin, "p1", file, { caption: "Larvae in the funnel", credit: "CSIR-CRI" });
    expect(r.photos).toEqual([{ index: 0, urls: { thumb: "https://img/k/t.webp", medium: "https://img/k/m.webp", large: "https://img/k/l.webp" }, caption: { en: "Larvae in the funnel" }, credit: "CSIR-CRI" }]);
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: "knowledge.photo.added", entityId: "p1" }));
  });

  it("stops at the photo limit", async () => {
    const { svc, media } = setup({ photos: Array.from({ length: MAX_PEST_PHOTOS }, () => ({ variants })), country_iso2: "GH" });
    await expect(svc.add(admin, "p1", file, {})).rejects.toMatchObject({ code: "photo_limit" });
    expect(media.processImage).not.toHaveBeenCalled();
  });

  it("agronomists and org admins can only change their own country's entries", async () => {
    const other = setup({ photos: [], country_iso2: "NG" });
    await expect(other.svc.add(agronomist, "p1", file, {})).rejects.toMatchObject({ status: 404 });
    const everywhere = setup({ photos: [], country_iso2: null });
    await expect(everywhere.svc.add(agronomist, "p1", file, {})).rejects.toMatchObject({ status: 404 });
    const mine = setup({ photos: [], country_iso2: "GH" });
    await expect(mine.svc.add(agronomist, "p1", file, {})).resolves.toMatchObject({ id: "p1" });
    expect(String((mine.sql.one.mock.calls[1] as unknown[])[0])).toContain("country_iso2 = $3");
  });

  it("removing a photo also deletes its stored image files", async () => {
    const { svc, media } = setup({ photos: [{ variants }, { variants: { thumb: "b/t.webp" } }], country_iso2: "GH" });
    const r = await svc.remove(admin, "p1", 0);
    expect(r.photos).toHaveLength(1);
    expect(media.removeVariants).toHaveBeenCalledWith(variants);
    await expect(svc.remove(admin, "p1", 5)).rejects.toMatchObject({ status: 404 });
  });
});
