import { CheckCircle2, Heart, MessageCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import { PhotoGallery } from "@/components/market/photo-gallery";
import { photoSrc, photoSrcSet } from "@/components/market/listing-tile";
import { SignedInLink } from "@/components/shell/signed-in";
import { Link } from "@/i18n/navigation";
import type { S } from "@/lib/api/browser";
import { money, unitLabel } from "@/lib/format";
import { cn } from "@/lib/utils";

type Post = S["Post"];
type Comment = S["Comment"];

const day = (iso: string | undefined, locale: string) =>
  iso ? new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(iso)) : "";

/** Like / comment for visitors: signed out it asks them to sign in (and come back to this post); signed in it opens the post in the app. */
function Actions({ post, locale }: { post: Post; locale: string }) {
  const t = useTranslations("pub");
  const inApp = `/app/community/posts/${post.id}`;
  const login = `/login?next=${encodeURIComponent(`/${locale}${inApp}`)}`;
  const btn = "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium text-muted-fg hover:bg-muted hover:text-foreground";
  return (
    <div className="flex flex-wrap items-center gap-1 border-t border-border pt-3">
      <SignedInLink className={btn} icon={<Heart aria-hidden className="size-4" />} signedIn={{ href: inApp, label: t("like") }} signedOut={{ href: login, label: t("signInToLike") }} />
      <SignedInLink className={btn} icon={<MessageCircle aria-hidden className="size-4" />} signedIn={{ href: inApp, label: t("comment") }} signedOut={{ href: login, label: t("signInToComment") }} />
    </div>
  );
}

/** A community post for signed-out visitors (server-rendered). `href` makes it a summary linking to the full post. */
export function PublicPost({ post, locale, href }: { post: Post; locale: string; href?: string }) {
  const t = useTranslations("pub");
  const tc = useTranslations("com");
  const name = post.author?.name ?? tc("someone");
  const price = post.price as { amount?: string; currency?: string; unit?: string } | null | undefined;
  const photos = post.photos ?? [];
  return (
    <article className="space-y-3 rounded-2xl border border-border bg-card p-4 sm:p-5">
      <header className="flex items-start gap-3">
        <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full bg-muted font-semibold text-foreground">{name.charAt(0).toUpperCase()}</span>
        <div className="min-w-0 flex-1">
          <p className="font-semibold leading-tight">{name}</p>
          <p className="text-xs text-muted-fg">
            {post.createdAt ? <time dateTime={post.createdAt}>{day(post.createdAt, locale)}</time> : null}
            {post.author?.reputation ? <> · {tc("reputation")} {post.author.reputation}</> : null}
          </p>
        </div>
        {post.type ? <span className="shrink-0 rounded-md border border-border px-2 py-0.5 text-xs font-medium">{tc(`type_${post.type}`)}</span> : null}
      </header>

      {price?.amount && price.currency ? (
        <p className="text-lg font-semibold tabular">{money(price.amount, price.currency, locale)}{price.unit ? <span className="text-sm font-normal text-muted-fg"> / {unitLabel(price.unit)}</span> : null}</p>
      ) : null}
      <p className={cn("whitespace-pre-line leading-relaxed", href && "line-clamp-5")}>{post.body}</p>

      {photos.length ? (href ? (
        <div className={cn("grid gap-2", photos.length > 1 ? "grid-cols-2" : "grid-cols-1")}>
          {photos.slice(0, 2).map((p) => photoSrc(p.urls) ? (
            <div key={p.id} className="aspect-[4/3] overflow-hidden rounded-xl border border-border bg-muted">
              {/* eslint-disable-next-line @next/next/no-img-element -- member uploads from our storage, already resized */}
              <img src={photoSrc(p.urls)} srcSet={photoSrcSet(p.urls)} sizes="(min-width: 768px) 320px, 50vw" alt="" loading="lazy" decoding="async" className="size-full object-cover" />
            </div>
          ) : null)}
        </div>
      ) : <PhotoGallery photos={photos} title={t("postBy", { name })} />) : null}

      <p className="flex flex-wrap gap-x-3 text-xs text-muted-fg">
        <span>{tc("reactions", { n: post.counts?.reactions ?? 0 })}</span>
        <span>{tc("comments", { n: post.counts?.comments ?? 0 })}</span>
        {href ? <Link href={href} prefetch={false} className="ms-auto font-semibold text-brand hover:underline">{t("readPost")}</Link> : null}
      </p>
      <Actions post={post} locale={locale} />
    </article>
  );
}

/** Threaded comments, read-only for visitors. */
export function PublicComments({ comments }: { comments: Comment[] }) {
  return <ol className="space-y-4">{comments.map((c) => <li key={c.id}><PublicComment c={c} depth={0} /></li>)}</ol>;
}

function PublicComment({ c, depth }: { c: Comment; depth: number }) {
  const t = useTranslations("pub");
  const tc = useTranslations("com");
  const name = c.author?.name ?? tc("someone");
  const accepted = depth === 0 && c.accepted;
  return (
    <div className={cn("space-y-2", depth > 0 && "border-s-2 border-border ps-4")}>
      <div className={cn("rounded-xl border p-3", accepted ? "border-up/40 bg-up/5" : "border-border")}>
        <p className="flex items-center gap-2 text-sm font-semibold">
          {name}
          {accepted ? <span className="inline-flex items-center gap-1 text-xs font-medium text-up-ink"><CheckCircle2 aria-hidden className="size-3.5" />{t("acceptedAnswer")}</span> : null}
        </p>
        <p className="mt-1 whitespace-pre-line text-sm leading-relaxed">{c.body}</p>
      </div>
      {c.replies?.length ? <ol className="space-y-3">{c.replies.map((r) => <li key={r.id}><PublicComment c={r} depth={depth + 1} /></li>)}</ol> : null}
    </div>
  );
}
