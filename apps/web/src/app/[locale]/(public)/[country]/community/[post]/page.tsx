import { ArrowLeft, MessageCircle } from "lucide-react";
import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { PublicComments, PublicPost } from "@/components/community/public-post";
import { SignedInLink } from "@/components/shell/signed-in";
import { PageFallback } from "@/components/ui/page-fallback";
import { buttonVariants } from "@/components/ui/primitives";
import { Link } from "@/i18n/navigation";
import { getCommunityPost, idFromSlug, liveData } from "@/lib/api/public";
import { packCountry } from "@/lib/countries";
import { cn, pick } from "@/lib/utils";

type P = PageProps<"/[locale]/[country]/community/[post]">;

async function load(slug: string) {
  const id = idFromSlug(slug);
  return id ? getCommunityPost(id) : null;
}

export async function generateMetadata({ params }: P): Promise<Metadata> {
  const { locale, post } = await params;
  const d = await load(post);
  if (!d?.post) return { robots: { index: false } };
  const t = await getTranslations({ locale, namespace: "pub" });
  return { title: t("postBy", { name: d.post.author?.name ?? "AgriPrice" }), description: (d.post.body ?? "").slice(0, 160), robots: { index: false, follow: true } };
}

async function Body({ params }: Pick<P, "params">) {
  const { locale, country, post } = await params;
  setRequestLocale(locale);
  const c = packCountry(country);
  if (!c) notFound();
  await liveData();
  const t = await getTranslations("pub");
  const tc = await getTranslations("com");
  const d = await load(post);
  if (!d?.post?.id) notFound();
  const inApp = `/app/community/posts/${d.post.id}`;
  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 py-10">
      <Link href={`/${country}/community`} className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-fg hover:text-foreground">
        <ArrowLeft aria-hidden className="size-4 rtl:rotate-180" />{t("backToCommunity", { country: pick(c.name, locale) })}
      </Link>
      <PublicPost post={d.post} locale={locale} />
      <section className="space-y-4" aria-labelledby="comments-title">
        <h2 id="comments-title" className="text-lg font-semibold">{tc("comments", { n: d.post.counts?.comments ?? d.comments.length })}</h2>
        {d.comments.length ? <PublicComments comments={d.comments} /> : <p className="text-sm text-muted-fg">{tc("noComments")}</p>}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card p-4">
          <p className="text-sm">{t("commentPrompt")}</p>
          <SignedInLink className={cn(buttonVariants())} icon={<MessageCircle aria-hidden className="size-4" />}
            signedIn={{ href: inApp, label: t("comment") }}
            signedOut={{ href: `/login?next=${encodeURIComponent(`/${locale}${inApp}`)}`, label: t("signInToComment") }} />
        </div>
      </section>
    </div>
  );
}

export default function CommunityPost({ params }: P) {
  return <Suspense fallback={<PageFallback />}><Body params={params} /></Suspense>;
}
