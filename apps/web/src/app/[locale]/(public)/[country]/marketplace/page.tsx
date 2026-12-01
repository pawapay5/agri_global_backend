import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { PriceCell } from "@/components/agri/price-cell";
import { PageHeader } from "@/components/content/page-header";
import { alternates, breadcrumbs, JsonLd } from "@/components/seo/json-ld";
import { PageFallback } from "@/components/ui/page-fallback";
import { ListingTile } from "@/components/market/listing-tile";
import { Skeleton } from "@/components/ui/primitives";
import { getListings, idSlug, liveData } from "@/lib/api/public";
import { countrySlug, packCountries, packCountry } from "@/lib/countries";
import { env } from "@/lib/env";
import { number, unitLabel } from "@/lib/format";
import { pick } from "@/lib/utils";

type P = PageProps<"/[locale]/[country]/marketplace">;

export function generateStaticParams() {
  return packCountries().map((c) => ({ country: countrySlug(c.iso2) }));
}

export async function generateMetadata({ params }: P): Promise<Metadata> {
  const { locale, country } = await params;
  const c = packCountry(country);
  if (!c) return {};
  const t = await getTranslations({ locale, namespace: "pub" });
  const vars = { country: pick(c.name, locale) };
  return { title: t("marketplaceTitle", vars), description: t("marketplaceDescription", vars), alternates: alternates(`/${country}/marketplace`, locale) };
}

async function Listings({ cc, country, locale }: { cc: string; country: string; locale: string }) {
  await liveData();
  const t = await getTranslations({ locale, namespace: "pub" });
  const page = await getListings(cc);
  if (!page) return <p className="text-muted-fg">{t("unavailable")}</p>;
  const items = page.data.filter((l) => l.id && l.title && (l.status === "active" || l.status === "low_stock"));
  if (!items.length) return <p className="rounded-xl bg-muted p-6 text-center text-sm text-muted-fg">{t("noListings")}</p>;
  return (
    <>
      <JsonLd data={{
        "@context": "https://schema.org", "@type": "ItemList",
        itemListElement: items.map((l, i) => ({ "@type": "ListItem", position: i + 1, url: `${env.siteUrl}/${locale}/${country}/marketplace/${idSlug(l.title!, l.id!)}` })),
      }} />
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {items.map((l) => (
          <li key={l.id}>
            <ListingTile href={`/${country}/marketplace/${idSlug(l.title!, l.id!)}`} title={l.title!} photo={l.photos?.[0]?.urls}
              price={l.pricePerUnit && l.currency && l.unit ? <PriceCell amount={l.pricePerUnit} currency={l.currency} unit={l.unit} /> : null}
              details={l.quantity ? [t("available", { qty: number(l.quantity, locale), unit: unitLabel(l.unit) })] : []}
              seller={l.seller ? { name: l.seller.displayName, verified: l.seller.verified } : null}
              chip={l.status === "low_stock" ? t("lowStock") : null} verifiedLabel={t("verifiedSeller")} noPhotoLabel={t("noPhoto")} />
          </li>
        ))}
      </ul>
    </>
  );
}

async function Body({ params }: Pick<P, "params">) {
  const { locale, country } = await params;
  setRequestLocale(locale);
  const c = packCountry(country);
  if (!c) notFound();
  const t = await getTranslations("pub");
  const vars = { country: pick(c.name, locale) };
  return (
    <div className="mx-auto max-w-6xl px-4 py-10">
      <JsonLd data={breadcrumbs([{ name: "AgriPrice", url: `/${locale}` }, { name: t("marketplaceTitle", vars), url: `/${locale}/${country}/marketplace` }], env.siteUrl)} />
      <PageHeader crumbs={[{ label: t("home"), href: "/" }, { label: t("marketplaceTitle", vars) }]} title={t("marketplaceTitle", vars)} description={t("marketplaceDescription", vars)} />
      <Suspense fallback={<Skeleton className="h-96" />}><Listings cc={c.iso2} country={country} locale={locale} /></Suspense>
    </div>
  );
}

export default function MarketplaceIndex({ params }: P) {
  return <Suspense fallback={<PageFallback />}><Body params={params} /></Suspense>;
}
