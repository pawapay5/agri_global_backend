/**
 * Requests that may legitimately take longer than the normal timeout get the long one: exports and downloads, file
 * uploads (virus scan + processing), and the assistant (an AI call plus translation and speech). Exported for tests.
 */
export function isSlow(method: string, path: string[]): boolean {
  const p = `/${path.join("/")}`;
  if (/\/(export|reports|download)(\/|$)/.test(p)) return true;
  if (method === "GET") return /^\/assistant\/messages\/[^/]+\/audio$/.test(p);
  return /^\/(admin\/prices\/import|assistant\/(messages|translate)|marketplace\/(seller-profile\/kyc|buyer-verification|listings\/[^/]+\/photos|orders\/[^/]+\/documents)|conversations\/[^/]+\/images)$/.test(p);
}
