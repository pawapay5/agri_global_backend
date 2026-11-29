"use client";
import { Info } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useId, useState, useSyncExternalStore } from "react";
import { useFxRates, useMe } from "@/lib/api/queries";
import { currencyForCountry, fxIsStale, indicative } from "@/lib/buyer-currency";
import { money, shortDate } from "@/lib/format";

const PREF = "ap_pay_currency";
/** Per-viewer convenience only; works (with the default) when storage is blocked. */
const store = {
  get: () => { try { return window.localStorage.getItem(PREF); } catch { return null; } },
  set: (v: string) => { try { window.localStorage.setItem(PREF, v); } catch { /* private mode */ } },
};
const noSubscribe = () => () => {};

/**
 * "≈ €2,950.21" under a checkout total, in the buyer's own currency, with the rate and its date. The charge itself is
 * always in the order currency; the buyer's card provider converts at its own rate, so this is labelled indicative.
 */
export function IndicativeAmount({ amount, currency }: { amount: number; currency: string }) {
  const t = useTranslations("fx");
  const locale = useLocale();
  const id = useId();
  const me = useMe();
  const fx = useFxRates(currency);
  const saved = useSyncExternalStore(noSubscribe, store.get, () => null);
  const [picked, setPicked] = useState<string | null>(null);
  const fallback = currencyForCountry(me.data?.residenceCountry ?? me.data?.country);
  const rates = fx.data?.rates ?? [];
  const choice = picked ?? saved ?? (fallback !== currency ? fallback : null);
  const target = choice && rates.some((r) => r.currency === choice) ? choice : null;
  const rate = target ? rates.find((r) => r.currency === target) : undefined;
  const value = rate ? indicative(amount, rate.rate) : null;
  if (fx.isError || (!fx.isPending && !rates.length)) return null;

  return (
    <div className="space-y-1.5 rounded-xl bg-muted/50 p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label htmlFor={id} className="text-muted-fg">{t("showIn")}</label>
        <select id={id} value={target ?? ""} onChange={(e) => { setPicked(e.target.value || null); if (e.target.value) store.set(e.target.value); }}
          className="h-9 rounded-lg border border-border bg-background px-2 text-sm">
          <option value="">{t("orderCurrencyOnly", { currency })}</option>
          {rates.map((r) => r.currency).sort().map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>
      {value != null && rate ? (
        <>
          <p className="text-base font-semibold" aria-live="polite">≈ {money(value, target!, locale)}</p>
          <p className="flex items-start gap-1.5 text-xs text-muted-fg">
            <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />
            <span>{t("note", { charge: money(amount, currency, locale), rate: Number(rate.rate).toPrecision(4), from: currency, to: target!,
              date: shortDate(rate.asOf, locale, { day: "numeric", month: "short", year: "numeric" }) })}{fxIsStale(rate.asOf) ? ` ${t("stale")}` : ""}</span>
          </p>
        </>
      ) : null}
    </div>
  );
}
