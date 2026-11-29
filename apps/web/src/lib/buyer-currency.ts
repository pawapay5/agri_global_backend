/**
 * The currency an overseas buyer thinks in, for showing indicative amounts at checkout. Only currencies the daily FX
 * flow covers are listed; anyone else sees US dollars. Charges are always made in the order currency.
 */
const EURO = "AT BE CY DE EE ES FI FR GR HR IE IT LT LU LV MT NL PT SI SK AD MC SM VA ME XK".split(" ");
const XOF = "BJ BF CI GW ML NE SN TG".split(" ");
const XAF = "CM CF TD CG GQ GA".split(" ");
const SINGLE: Record<string, string> = {
  US: "USD", GB: "GBP", GH: "GHS", NG: "NGN", KE: "KES", UG: "UGX", TZ: "TZS", ZA: "ZAR", AE: "AED", CN: "CNY", IN: "INR", JP: "JPY", KR: "KRW",
  CA: "CAD", AU: "AUD", CH: "CHF", LI: "CHF", SE: "SEK", NO: "NOK", DK: "DKK", PL: "PLN", TR: "TRY", SA: "SAR", QA: "QAR", EG: "EGP", MA: "MAD",
  SG: "SGD", MY: "MYR", BR: "BRL", MX: "MXN", IL: "ILS",
};

/** Currency for a country, or USD when we don't carry its currency (exported for tests). */
export function currencyForCountry(iso2?: string | null): string {
  if (!iso2) return "USD";
  const c = iso2.toUpperCase();
  if (EURO.includes(c)) return "EUR";
  if (XOF.includes(c)) return "XOF";
  if (XAF.includes(c)) return "XAF";
  return SINGLE[c] ?? "USD";
}

/** Rates older than this are flagged as possibly out of date. */
export const STALE_FX_DAYS = 3;
export const fxIsStale = (asOf: string, now = Date.now()) => now - new Date(`${asOf}T00:00:00Z`).getTime() > STALE_FX_DAYS * 86_400_000;

/** Amount in the target currency at an indicative rate (units of target per 1 base), or null if there's no rate. */
export function indicative(amount: number, rate: string | null | undefined): number | null {
  const r = Number(rate);
  return Number.isFinite(amount) && Number.isFinite(r) && r > 0 ? amount * r : null;
}
