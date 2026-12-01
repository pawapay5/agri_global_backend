import { describe, expect, it, vi } from "vitest";
import { refreshWebContent, WEB_CONTENT_TABLES } from "./web-revalidate";

describe("refreshing the website's content pages after an admin edit", () => {
  it("asks the web app to refresh its content cache, with the shared secret", async () => {
    const f = vi.fn(async () => new Response("{}", { status: 200 }));
    await expect(refreshWebContent({ WEB_REVALIDATE_URL: "http://web:3000/api/revalidate", REVALIDATE_SECRET: "s3cret" }, f as never)).resolves.toBe(true);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit & { headers: Record<string, string> }];
    expect(url).toBe("http://web:3000/api/revalidate");
    expect(init.headers["x-revalidate-secret"]).toBe("s3cret");
    expect(JSON.parse(String(init.body))).toEqual({ tags: ["content"] });
  });
  it("does nothing when it isn't configured, and never throws when the web app is down", async () => {
    const f = vi.fn();
    await expect(refreshWebContent({}, f as never)).resolves.toBe(false);
    expect(f).not.toHaveBeenCalled();
    const down = vi.fn(async () => { throw new Error("ECONNREFUSED"); });
    await expect(refreshWebContent({ WEB_REVALIDATE_URL: "http://web", REVALIDATE_SECRET: "s" }, down as never)).resolves.toBe(false);
  });
  it("covers the content the public pages show", () => {
    for (const t of ["faqs", "help_articles", "success_stories", "crop_guides", "pest_diseases"]) expect(WEB_CONTENT_TABLES.has(t)).toBe(true);
  });
});
