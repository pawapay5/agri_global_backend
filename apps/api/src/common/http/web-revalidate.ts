import { Logger } from "@nestjs/common";

const log = new Logger("web-revalidate");

/** Admin tables whose rows the public pages show from the web app's "content" cache (help, FAQs, stories, guides…). */
export const WEB_CONTENT_TABLES = new Set(["faqs", "help_articles", "success_stories", "crop_guides", "pest_diseases", "plans"]);

/**
 * Asks the web app to refresh its cached content pages now (POST WEB_REVALIDATE_URL, tags ["content"]), so an admin's
 * edit shows straight away instead of when the cache expires. Best effort and non-blocking: if it's unset or the web
 * app is down, the pages still refresh on their own schedule, so failures are only logged.
 */
export function refreshWebContent(env: NodeJS.ProcessEnv = process.env, fetcher: typeof fetch = fetch): Promise<boolean> {
  const url = env.WEB_REVALIDATE_URL, secret = env.REVALIDATE_SECRET;
  if (!url || !secret) return Promise.resolve(false);
  return fetcher(url, {
    method: "POST",
    headers: { "content-type": "application/json", "x-revalidate-secret": secret },
    body: JSON.stringify({ tags: ["content"] }),
    signal: AbortSignal.timeout(5_000),
  }).then((res) => {
    if (!res.ok) log.warn(`web revalidate rejected (${res.status})`);
    return res.ok;
  }, (err: unknown) => {
    log.warn(`web revalidate failed: ${(err as Error).message}`);
    return false;
  });
}
