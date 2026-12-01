"use client";
import { ChevronLeft, ChevronRight, Package } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { photoSrc, photoSrcSet, type PhotoUrls } from "./listing-tile";

type Photo = { id?: string; urls?: PhotoUrls };

/**
 * A product gallery: one main photo shown whole (never cropped, on a neutral backdrop, whatever its shape), arrows
 * and a counter, and thumbnails underneath. Arrow keys work when it has focus. Used by both marketplaces.
 */
export function PhotoGallery({ photos, title }: { photos: Photo[]; title: string }) {
  const t = useTranslations("gallery");
  const usable = photos.filter((p) => photoSrc(p.urls));
  const [i, setI] = useState(0);
  const n = usable.length;
  if (!n) {
    return (
      <div className="flex aspect-[4/3] flex-col items-center justify-center gap-2 rounded-2xl border border-border bg-muted text-muted-fg">
        <Package aria-hidden className="size-9" /><span className="text-sm">{t("none")}</span>
      </div>
    );
  }
  const at = Math.min(i, n - 1);
  const go = (d: number) => setI((at + d + n) % n);
  const cur = usable[at]!;

  return (
    <div className="space-y-3">
      <div role="group" aria-roledescription={t("gallery")} aria-label={t("photos", { title })} tabIndex={n > 1 ? 0 : -1}
        onKeyDown={(e) => { if (e.key === "ArrowRight") go(1); if (e.key === "ArrowLeft") go(-1); }}
        className="relative aspect-[4/3] overflow-hidden rounded-2xl border border-border bg-muted outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {/* eslint-disable-next-line @next/next/no-img-element -- seller uploads from our storage, already resized by the API */}
        <img key={cur.id ?? at} src={photoSrc(cur.urls)} srcSet={photoSrcSet(cur.urls)} sizes="(min-width: 1024px) 60vw, 100vw"
          alt={t("photoOf", { n: at + 1, total: n, title })} decoding="async" className="size-full object-contain" />
        {n > 1 ? (
          <>
            <button type="button" onClick={() => go(-1)} aria-label={t("previous")}
              className="absolute start-3 top-1/2 grid size-9 -translate-y-1/2 place-items-center rounded-full border border-border bg-card text-foreground shadow-sm hover:bg-muted">
              <ChevronLeft aria-hidden className="size-5 rtl:rotate-180" />
            </button>
            <button type="button" onClick={() => go(1)} aria-label={t("next")}
              className="absolute end-3 top-1/2 grid size-9 -translate-y-1/2 place-items-center rounded-full border border-border bg-card text-foreground shadow-sm hover:bg-muted">
              <ChevronRight aria-hidden className="size-5 rtl:rotate-180" />
            </button>
            <span aria-hidden className="absolute bottom-3 end-3 rounded-md bg-card px-2 py-0.5 text-xs font-medium tabular shadow-sm">{at + 1} / {n}</span>
          </>
        ) : null}
      </div>
      {n > 1 ? (
        <ul className="flex gap-2 overflow-x-auto pb-1" aria-label={t("thumbnails")}>
          {usable.map((p, k) => (
            <li key={p.id ?? k} className="shrink-0">
              <button type="button" onClick={() => setI(k)} aria-label={t("show", { n: k + 1 })} aria-current={k === at ? "true" : undefined}
                className={cn("block size-16 overflow-hidden rounded-lg border-2 bg-muted sm:size-20", k === at ? "border-brand" : "border-transparent opacity-75 hover:opacity-100")}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={p.urls?.thumb && /^https?:\/\//.test(p.urls.thumb) ? p.urls.thumb : photoSrc(p.urls)} alt="" loading="lazy" decoding="async" className="size-full object-cover" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
