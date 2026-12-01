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
import { alternates, breadcrumbs, JsonLd } from "@/components/seo/json-ld";
import { getCommunityPost, idFromSlug, liveData, postSlug } from "@/lib/api/public";
import { env } from "@/lib/env";
import { packCountry } from "@/lib/countries";
import { cn, pick } from "@/lib/utils";

type P = PageProps<"/[locale]/[country]/community/[post]">;

async function load(slug: string) {
  const id = idFromSlug(slug);
  return id ? getCommunityPost(id) : null;
}

/** A short title from the post's own words (posts have no title), for search results and the browser tab. */
const headline = (body: string | undefined) => {
  const text = (body ?? "").replace(/\s+/g, " ").trim();
  return text.length > 70 ? `${text.slice(0, 67).replace(/\s+\S*$/, "")}…` : text;
};

export async function generateMetadata({ params }: P): Promise<Metadata> {
  const { locale, country, post } = await params;
  const d = await load(post);
  if (!d?.post?.id) return { robots: { index: false } };
  const t = await getTranslations({ locale, namespace: "pub" });
  const photo = d.post.photos?.[0]?.urls?.large;
  const title = headline(d.post.body) || t("postBy", { name: d.post.author?.name ?? "AgriPrice" });
  return {
    title, description: (d.post.body ?? "").replace(/\s+/g, " ").slice(0, 160),
    alternates: alternates(`/${country}/community/${postSlug(d.post.body, d.post.id)}`, locale),
    openGraph: { title, description: (d.post.body ?? "").slice(0, 200), type: "article", publishedTime: d.post.createdAt, images: photo && /^https?:\/\//.test(photo) ? [photo] : undefined },
  };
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
  const url = `${env.siteUrl}/${locale}/${country}/community/${postSlug(d.post.body, d.post.id)}`;
  const author = (name: string | null | undefined) => ({ "@type": "Person", name: name ?? "AgriPrice member" });
  // schema.org DiscussionForumPosting: lets search engines show the question, its answers and their counts.
  const forum = {
    "@context": "https://schema.org", "@type": "DiscussionForumPosting", url, mainEntityOfPage: url,
    headline: headline(d.post.body), text: d.post.body, datePublished: d.post.createdAt, author: author(d.post.author?.name),
    image: (d.post.photos ?? []).map((p) => p.urls?.large).filter((u): u is string => Boolean(u && /^https?:\/\//.test(u))),
    interactionStatistic: [
      { "@type": "InteractionCounter", interactionType: "https://schema.org/LikeAction", userInteractionCount: d.post.counts?.reactions ?? 0 },
      { "@type": "InteractionCounter", interactionType: "https://schema.org/CommentAction", userInteractionCount: d.post.counts?.comments ?? 0 },
    ],
    comment: d.comments.map((cm) => ({ "@type": "Comment", text: cm.body, datePublished: cm.createdAt, author: author(cm.author?.name) })),
  };
  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 py-10">
      <JsonLd data={[forum, breadcrumbs([
        { name: "AgriPrice", url: `/${locale}` },
        { name: t("communityTitle", { country: pick(c.name, locale) }), url: `/${locale}/${country}/community` },
        { name: headline(d.post.body), url: `/${locale}/${country}/community/${postSlug(d.post.body, d.post.id)}` },
      ], env.siteUrl)]} />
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
