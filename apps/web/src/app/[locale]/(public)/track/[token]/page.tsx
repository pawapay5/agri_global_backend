import { CircleDot, ExternalLink, FileText, Globe2, Package, Ship } from "lucide-react";
import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { connection } from "next/server";
import { Suspense } from "react";
import { Card, CardTitle, Skeleton } from "@/components/ui/primitives";
import type { S } from "@/lib/api/browser";
import { upstreamSignal } from "@/lib/auth/tokens";
import { env } from "@/lib/env";
import { countryName } from "@/lib/world-countries";

type P = PageProps<"/[locale]/track/[token]">;
const TOKEN_RE = /^[A-Za-z0-9_-]{20,64}$/;

/** Never indexed or previewed: the link is private to whoever it was sent to. Static, so the page shell can prerender. */
export const metadata: Metadata = { title: "Order tracking", robots: { index: false, follow: false, nocache: true }, referrer: "no-referrer" };

/** The token is read inside Suspense: the shell prerenders, the order loads at request time. */
export default function Page({ params }: P) {
  return <Suspense fallback={<div className="mx-auto max-w-3xl px-4 py-10"><Skeleton className="h-96" /></div>}><Body params={params} /></Suspense>;
}

async function Body({ params }: { params: P["params"] }) {
  const { locale, token } = await params;
  setRequestLocale(locale);
  return <Tracking locale={locale} token={token} />;
}

const fmtDate = (iso: string, locale: string, time = false) =>
  new Intl.DateTimeFormat(locale, time ? { dateStyle: "medium", timeStyle: "short" } : { dateStyle: "medium", timeZone: "UTC" }).format(new Date(time ? iso : `${iso.slice(0, 10)}T00:00:00Z`));

async function Tracking({ locale, token }: { locale: string; token: string }) {
  await connection();
  const t = await getTranslations({ locale, namespace: "trade" });
  const tm = await getTranslations({ locale, namespace: "mp" });
  let d: S["PublicTracking"] | null = null;
  if (TOKEN_RE.test(token)) {
    try {
      const r = await fetch(`${env.apiUrl}/v1/track/${encodeURIComponent(token)}`, { cache: "no-store", signal: upstreamSignal() });
      if (r.ok) d = (await r.json()) as S["PublicTracking"];
    } catch { d = null; }
  }
  if (!d) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16 text-center">
        <h1 className="text-2xl font-bold">{t("trackGone")}</h1>
        <p className="mt-2 text-muted-fg">{t("trackGoneBody")}</p>
      </div>
    );
  }
  const status = (s: string) => (tm.has(`status_${s}`) ? tm(`status_${s}` as "status_in_transit") : s.replace(/_/g, " "));
  const sh = d.shipment;
  const tr = d.trade;
  const safeUrl = sh?.trackingUrl && /^https?:\/\//i.test(sh.trackingUrl) ? sh.trackingUrl : null;
  return (
    <div className="mx-auto max-w-3xl space-y-5 px-4 py-10">
      <div>
        <p className="text-sm text-muted-fg">{t("trackReference", { ref: d.reference })}</p>
        <h1 className="text-2xl font-bold">{status(d.status)}</h1>
        <p className="mt-1 text-sm text-muted-fg">{t("trackPlaced", { date: fmtDate(d.placedAt, locale) })}{d.seller.displayName ? ` · ${t("trackSeller", { name: d.seller.displayName, country: d.seller.country ? countryName(d.seller.country, locale) : "" })}` : ""}</p>
      </div>

      {tr.type === "export" ? (
        <Card className="space-y-1">
          <CardTitle className="flex items-center gap-2 text-base"><Globe2 aria-hidden className="size-5 text-brand" />{t("internationalOrder")}</CardTitle>
          <p className="text-sm"><span className="font-semibold">{tr.incoterm}</span>{tr.destinationCountry ? ` · ${t("shipsTo", { place: `${countryName(tr.destinationCountry, locale)}${tr.destinationPort ? `, ${tr.destinationPort}` : ""}` })}` : ""}</p>
        </Card>
      ) : null}

      <Card className="space-y-3">
        <CardTitle className="flex items-center gap-2 text-base"><Ship aria-hidden className="size-5 text-brand" />{t("shipment")}</CardTitle>
        {sh ? (
          <dl className="grid gap-2 text-sm sm:grid-cols-2">
            <div><dt className="text-muted-fg">{t("carrier")}</dt><dd className="font-medium">{sh.carrier} · {t(`mode_${sh.mode ?? "sea"}` as "mode_sea")}</dd></div>
            <div><dt className="text-muted-fg">{t("trackingNumber")}</dt><dd className="font-mono font-medium">{sh.trackingNumber}
              {safeUrl ? <a href={safeUrl} target="_blank" rel="noopener noreferrer" className="ms-2 inline-flex items-center gap-1 font-sans text-brand hover:underline">{t("trackOnCarrier")}<ExternalLink aria-hidden className="size-3.5" /></a> : null}</dd></div>
            {sh.departedAt ? <div><dt className="text-muted-fg">{t("departed")}</dt><dd>{fmtDate(sh.departedAt, locale)}</dd></div> : null}
            {sh.eta ? <div><dt className="text-muted-fg">{t("eta")}</dt><dd className="font-medium">{fmtDate(sh.eta, locale)}</dd></div> : null}
          </dl>
        ) : <p className="text-sm text-muted-fg">{t("noShipment")}</p>}
      </Card>

      <Card className="space-y-2">
        <CardTitle className="flex items-center gap-2 text-base"><Package aria-hidden className="size-5 text-brand" />{t("trackGoods")}</CardTitle>
        <ul className="text-sm">{d.items.map((i, n) => <li key={n}>{i.title} · {Number(i.quantity).toLocaleString(locale)} {i.unit}</li>)}</ul>
      </Card>

      <Card className="space-y-3">
        <CardTitle className="text-base">{t("trackTimeline")}</CardTitle>
        <ol className="space-y-3 border-s-2 border-border ps-4 text-sm">
          {d.timeline.map((e, n) => {
            const Icon = e.kind === "shipment" ? Ship : e.kind === "document" ? FileText : CircleDot;
            return (
              <li key={n} className="relative">
                <span aria-hidden className="absolute -start-[25px] top-0.5 flex size-4 items-center justify-center rounded-full bg-card text-brand"><Icon className="size-3.5" /></span>
                <p className="font-medium">{e.kind === "status" ? status(e.status ?? "") : e.kind === "shipment" ? t("tlShipment", { carrier: e.carrier ?? "", number: e.trackingNumber ?? "" })
                  : t("tlDocument", { kind: t(`odoc_${e.documentKind ?? "other"}` as "odoc_other") })}</p>
                {e.kind === "shipment" && e.eta ? <p className="text-muted-fg">{t("tlEta", { date: fmtDate(e.eta, locale) })}</p> : null}
                <time dateTime={e.at} className="text-xs text-muted-fg">{fmtDate(e.at, locale, true)}</time>
              </li>
            );
          })}
        </ol>
      </Card>
      <p className="text-xs text-muted-fg">{t("trackPrivacy")}</p>
    </div>
  );
}
