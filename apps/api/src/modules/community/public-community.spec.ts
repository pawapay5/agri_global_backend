import "reflect-metadata";
import { describe, expect, it, vi } from "vitest";
import { publicName } from "./community.logic";
import { CommunityService } from "./community.module";

describe("authors on public pages", () => {
  it("show first name and last initial, never the full name", () => {
    expect(publicName("Ama Mensah")).toBe("Ama M.");
    expect(publicName("  Kwame  Nkrumah  Boateng ")).toBe("Kwame B.");
    expect(publicName("Kofi")).toBe("Kofi");
    expect(publicName(null)).toBeNull();
    expect(publicName("   ")).toBeNull();
  });
});

const post = { id: "11111111-1111-4111-8111-111111111111", author_id: "a1", type: "tip", body: "Dry maize well before storing.", commodity_id: null, market_id: null, price: null,
  price_observation_id: null, photos: [], status: "visible", accepted_comment_id: null, comment_count: 1, reaction_count: 3, share_count: 0, created_at: new Date("2026-11-30T08:00:00Z") };

function setup() {
  const sql = {
    many: vi.fn(async (q: string) => q.includes("FROM comments")
      ? [{ id: "c1", parent_id: null, name: "Yaw Owusu", body: "Thanks!", created_at: new Date("2026-11-30T09:00:00Z") }]
      : [post]),
    one: vi.fn(async (q: string) => q.includes("FROM users u WHERE u.id")
      ? { id: "a1", name: "Ama Mensah", rep: 12, badges: [] }
      : q.includes("FROM reactions") ? { type: "like" } : post),
  };
  const svc = new CommunityService(sql as never, {} as never, { urls: () => ({}) } as never, {} as never, {} as never);
  return { svc, sql };
}

describe("read-only community for signed-out visitors", () => {
  it("lists the newest visible posts, with short author names and no account ids or viewer data", async () => {
    const { svc, sql } = setup();
    const r = await svc.publicFeed({ country: "GH", limit: 20 });
    expect(r.data[0]).toMatchObject({ body: "Dry maize well before storing.", author: { name: "Ama M.", reputation: 12 }, myReaction: null, counts: { reactions: 3, comments: 1 } });
    expect(r.data[0]!.author).not.toHaveProperty("id");
    expect(sql.one.mock.calls.some((c) => String((c as unknown[])[0]).includes("FROM reactions"))).toBe(false);
    const feedSql = String((sql.many.mock.calls[0] as unknown[])[0]);
    expect(feedSql).toContain("p.status = 'visible'");
    expect(feedSql).toContain("u.suspended_at IS NULL");
  });

  it("shows a post with its comments, commenters also as first name and last initial", async () => {
    const { svc } = setup();
    const r = await svc.publicPost(post.id);
    expect(r.post.author.name).toBe("Ama M.");
    expect(r.comments).toEqual([expect.objectContaining({ body: "Thanks!", author: { name: "Yaw O." } })]);
  });

  it("hidden or removed posts aren't shown", async () => {
    const { svc, sql } = setup();
    sql.one.mockResolvedValueOnce(undefined as never);
    await expect(svc.publicPost(post.id)).rejects.toMatchObject({ status: 404 });
  });
});
