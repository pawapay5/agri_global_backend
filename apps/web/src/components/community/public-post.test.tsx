// @vitest-environment happy-dom
import { cleanup, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@/test/render";

const h = vi.hoisted(() => ({ role: null as string | null }));
vi.mock("@/i18n/navigation", () => ({ Link: ({ href, children, className }: { href: string; className?: string; children: React.ReactNode }) => <a href={href} className={className}>{children}</a> }));
vi.mock("@/components/shell/signed-in", () => ({
  SignedInLink: ({ signedIn, signedOut, icon }: { signedIn: { href: string; label: string }; signedOut: { href: string; label: string }; icon?: React.ReactNode }) => {
    const l = h.role ? signedIn : signedOut;
    return <a href={l.href}>{icon}{l.label}</a>;
  },
}));
const { PublicComments, PublicPost } = await import("./public-post");

const post = {
  id: "11111111-1111-4111-8111-111111111111", type: "question" as const, body: "When is the best time to plant maize in Bono?",
  author: { name: "Ama M.", reputation: 12, badges: [] }, photos: [], counts: { comments: 2, reactions: 5, shares: 0 }, createdAt: "2026-11-30T08:00:00Z", myReaction: null,
};

afterEach(cleanup);
beforeEach(() => { h.role = null; });

describe("community on public pages", () => {
  it("anyone can read a post, with the author as first name and last initial", () => {
    renderWithIntl(<PublicPost post={post as never} locale="en" />);
    expect(screen.getByText("When is the best time to plant maize in Bono?")).toBeTruthy();
    expect(screen.getByText("Ama M.")).toBeTruthy();
    expect(screen.getByText("Question")).toBeTruthy();
    expect(screen.getByText("5 reactions")).toBeTruthy();
    expect(screen.getByText("2 comments")).toBeTruthy();
  });

  it("signed out, liking and commenting ask them to sign in and come back to this post", () => {
    renderWithIntl(<PublicPost post={post as never} locale="en" />);
    const back = `/login?next=${encodeURIComponent(`/en/app/community/posts/${post.id}`)}`;
    expect(screen.getByRole("link", { name: "Sign in to like" }).getAttribute("href")).toBe(back);
    expect(screen.getByRole("link", { name: "Sign in to comment" }).getAttribute("href")).toBe(back);
  });

  it("signed in, they go straight to the post in the app to like or comment", () => {
    h.role = "farmer";
    renderWithIntl(<PublicPost post={post as never} locale="en" />);
    expect(screen.getByRole("link", { name: "Like" }).getAttribute("href")).toBe(`/app/community/posts/${post.id}`);
    expect(screen.getByRole("link", { name: "Comment" }).getAttribute("href")).toBe(`/app/community/posts/${post.id}`);
  });

  it("in the list, a post is a summary that links to the full post", () => {
    renderWithIntl(<PublicPost post={post as never} locale="en" href="/gh/community/when-is-the-best-time-11111111-1111-4111-8111-111111111111" />);
    expect(screen.getByRole("link", { name: "Read post" }).getAttribute("href")).toBe("/gh/community/when-is-the-best-time-11111111-1111-4111-8111-111111111111");
  });

  it("shows comments and replies read-only, with the accepted answer marked", () => {
    renderWithIntl(<PublicComments comments={[
      { id: "c1", body: "Plant at the start of the rains.", accepted: true, author: { name: "Yaw O." }, replies: [{ id: "c2", body: "Thank you!", author: { name: "Ama M." }, replies: [] }] },
    ] as never} />);
    expect(screen.getByText("Plant at the start of the rains.")).toBeTruthy();
    expect(screen.getByText("Thank you!")).toBeTruthy();
    expect(screen.getByText("Accepted answer")).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull(); // no way to comment without signing in
  });
});
