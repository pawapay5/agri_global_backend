import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { PublicPost } from "@/components/community/public-post";
import { PageHeader } from "@/components/content/page-header";
import { SignedInLink } from "@/components/shell/signed-in";
import { PageFallback } from "@/components/ui/page-fallback";
import { buttonVariants, Skeleton } from "@/components/ui/primitives";
import { getCommunityFeed, liveData, postSlug } from "@/lib/api/public";
import { countrySlug, packCountries, packCountry } from "@/lib/countries";
import { alternates } from "@/components/seo/json-ld";
import { pick } from "@/lib/utils";

type P = PageProps<"/[locale]/[country]/community">;

export function generateStaticParams() {
  return packCountries().map((c) => ({ country: countrySlug(c.iso2) }));
}

/** Readable but not indexed: posts are written by members for the community, not for search engines. */
export async function generateMetadata({ params }: P): Promise<Metadata> {
  const { locale, country } = await params;
  const c = packCountry(country);
  if (!c) return {};
  const t = await getTranslations({ locale, namespace: "pub" });
  const vars = { country: pick(c.name, locale) };
  return { title: t("communityTitle", vars), description: t("communityDescription", vars), alternates: alternates(`/${country}/community`, locale), robots: { index: false, follow: true } };
}

async function Feed({ cc, country, locale }: { cc: string; country: string; locale: string }) {
  await liveData();
  const t = await getTranslations({ locale, namespace: "pub" });
  const page = await getCommunityFeed(cc);
  if (!page) return <p className="text-muted-fg">{t("unavailable")}</p>;
  const posts = page.data.filter((p) => p.id);
  if (!posts.length) return <p className="rounded-xl bg-muted p-6 text-center text-sm text-muted-fg">{t("noPosts")}</p>;
  return (
    <ol className="space-y-4">
      {posts.map((p) => <li key={p.id}><PublicPost post={p} locale={locale} href={`/${country}/community/${postSlug(p.body, p.id!)}`} /></li>)}
    </ol>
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
    <div className="mx-auto max-w-3xl px-4 py-10">
      <PageHeader crumbs={[{ label: t("home"), href: "/" }, { label: t("communityTitle", vars) }]} title={t("communityTitle", vars)} description={t("communityDescription", vars)} />
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card p-4">
        <div>
          <p className="font-semibold">{t("communityJoin")}</p>
          <p className="text-sm text-muted-fg">{t("communityJoinBody")}</p>
        </div>
        <SignedInLink className={buttonVariants()} signedIn={{ href: "/app/community", label: t("goToCommunity") }}
          signedOut={{ href: `/login?next=${encodeURIComponent(`/${locale}/app/community`)}`, label: t("signInToPost") }} />
      </div>
      <Suspense fallback={<Skeleton className="h-96" />}><Feed cc={c.iso2} country={country} locale={locale} /></Suspense>
    </div>
  );
}

export default function CommunityIndex({ params }: P) {
  return <Suspense fallback={<PageFallback />}><Body params={params} /></Suspense>;
}
