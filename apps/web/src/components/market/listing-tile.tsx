import { BadgeCheck, Package } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "@/i18n/navigation";
import { cn } from "@/lib/utils";

export type PhotoUrls = { thumb?: string; medium?: string; large?: string } | null | undefined;

const isHttp = (u?: string): u is string => !!u && /^https?:\/\//.test(u);

/** srcSet from the API's image sizes (thumb 320, medium 800, large 1600 px), so phones download the small one. */
export function photoSrcSet(u: PhotoUrls): string | undefined {
  const set = [[u?.thumb, 320], [u?.medium, 800], [u?.large, 1600]].filter(([s]) => isHttp(s as string | undefined)).map(([s, w]) => `${s} ${w}w`);
  return set.length ? set.join(", ") : undefined;
}

export function photoSrc(u: PhotoUrls): string | undefined {
  return [u?.medium, u?.large, u?.thumb].find(isHttp);
}

/**
 * One listing in a grid, for both the public and the signed-in marketplace (no hooks: usable from server and client).
 * Price first, then what it is and how much there is, then who sells it. A plain image area: the photo fills it, or a
 * quiet placeholder when there's none. Status chips are solid, readable on any photo.
 */
export function ListingTile({ href, title, photo, price, details, seller, chip, verifiedLabel, noPhotoLabel }: {
  href: string; title: string; photo: PhotoUrls; price: ReactNode; details: string[];
  seller?: { name?: string | null; verified?: boolean | null } | null; chip?: string | null; verifiedLabel: string; noPhotoLabel: string;
}) {
  const src = photoSrc(photo);
  return (
    <Link href={href} prefetch={false}
      className="group flex h-full flex-col overflow-hidden rounded-2xl border border-border bg-card outline-none transition-colors hover:border-foreground/25 focus-visible:ring-2 focus-visible:ring-ring">
      <div className="relative aspect-[4/3] overflow-hidden border-b border-border bg-muted">
        {src ? (
          // eslint-disable-next-line @next/next/no-img-element -- seller uploads from our storage, already resized by the API
          <img src={src} srcSet={photoSrcSet(photo)} sizes="(min-width: 1280px) 25vw, (min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw"
            alt="" loading="lazy" decoding="async" className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.02] motion-reduce:transition-none" />
        ) : (
          <span className="flex size-full flex-col items-center justify-center gap-1.5 text-muted-fg">
            <Package aria-hidden className="size-7" /><span className="text-xs">{noPhotoLabel}</span>
          </span>
        )}
        {chip ? <span className="absolute start-2.5 top-2.5 rounded-md bg-card px-2 py-0.5 text-xs font-medium text-foreground shadow-sm">{chip}</span> : null}
      </div>
      <div className="flex flex-1 flex-col gap-1 p-4">
        <div className="text-lg font-semibold tabular">{price}</div>
        <h3 className="line-clamp-2 text-sm font-medium leading-snug">{title}</h3>
        {details.length ? <p className="text-xs text-muted-fg">{details.join(" · ")}</p> : null}
        {seller?.name ? (
          <p className={cn("mt-auto flex items-center gap-1 border-t border-border pt-3 text-xs text-muted-fg")}>
            <span className="truncate">{seller.name}</span>
            {seller.verified ? <BadgeCheck aria-label={verifiedLabel} className="size-3.5 shrink-0 text-brand" /> : null}
          </p>
        ) : null}
      </div>
    </Link>
  );
}
