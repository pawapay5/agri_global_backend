"use client";
import { Bug, ClipboardCheck, Leaf, Sprout } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { EmptyState } from "@/components/agri/empty-state";
import { StatCard } from "@/components/agri/stat-card";
import { Badge, Card, CardTitle, Skeleton } from "@/components/ui/primitives";
import { Link } from "@/i18n/navigation";
import { useKnowledgeSummary } from "@/lib/api/admin";
import { number, relativeTime } from "@/lib/format";
import { pick } from "@/lib/utils";

const ICONS = { crop_guides: Sprout, pest_diseases: Bug, fertiliser_rules: Leaf } as const;
type KTable = keyof typeof ICONS;

/**
 * The agronomist's overview: what waits for their sign-off and what is live, per knowledge table. A guide or pest entry is
 * shown to farmers once published; a fertiliser plan only once signed off. Editing anything clears the sign-off.
 */
export function KnowledgeOverview() {
  const t = useTranslations("adm");
  const locale = useLocale();
  const q = useKnowledgeSummary();
  const s = q.data;
  const waiting = s?.tables.reduce((a, x) => a + x.awaitingSignOff, 0) ?? 0;
  const href = (table: string) => `/admin/catalogue?table=${table}`;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">{t("overview")}</h1>
        <p className="mt-1 text-sm text-muted-fg">{s?.country ? t("knIntroCountry", { country: s.country }) : t("knIntro")}</p>
      </div>

      {q.isError ? <EmptyState title={t("knFailed")} /> : q.isPending ? <Skeleton className="h-28" /> : s ? (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            {s.tables.map((x) => {
              const Icon = ICONS[x.table as KTable];
              return (
                <Link key={x.table} href={href(x.table)} className="block rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <StatCard label={t(`kn_${x.table}` as "knIntro")} icon={<Icon aria-hidden className="size-4" />}
                    value={x.awaitingSignOff ? t("knWaiting", { n: number(x.awaitingSignOff, locale) }) : t("nothingWaiting")}
                    footer={t("knLiveDrafts", { live: number(x.published, locale), drafts: number(x.drafts, locale) })} />
                </Link>
              );
            })}
          </div>

          <Card className="space-y-3">
            <CardTitle className="flex items-center gap-2"><ClipboardCheck aria-hidden className="size-4" />{t("knAwaitingTitle")}</CardTitle>
            {!s.awaiting.length ? <p className="text-sm text-muted-fg">{t("knAllSignedOff")}</p> : (
              <>
                <p className="text-sm text-muted-fg">{t("knAwaitingHint")}</p>
                <ul className="divide-y divide-border text-sm">
                  {s.awaiting.map((a) => (
                    <li key={`${a.table}-${a.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
                      <Link href={href(a.table)} className="flex-1 font-medium hover:underline">{pick(a.label, locale) || t(`kn_${a.table}` as "knIntro")}</Link>
                      <span className="text-xs text-muted-fg">{t(`kn_${a.table}` as "knIntro")}</span>
                      {a.status === "published" && a.table !== "fertiliser_rules"
                        ? <Badge tone="forecast">{t("knLiveUnreviewed")}</Badge> : <Badge tone="neutral">{t("knDraft")}</Badge>}
                      <span className="text-xs text-muted-fg" suppressHydrationWarning>{t("knEdited", { when: relativeTime(a.updatedAt, locale), v: a.version })}</span>
                    </li>
                  ))}
                </ul>
                {waiting > s.awaiting.length ? <p className="text-xs text-muted-fg">{t("knMore", { n: number(waiting - s.awaiting.length, locale) })}</p> : null}
              </>
            )}
          </Card>

          <div className="flex flex-wrap gap-4 text-sm font-semibold">
            <Link href="/admin/catalogue?table=crop_guides" className="text-brand hover:underline">{t("catalogue")} →</Link>
            <Link href="/admin/models" className="text-brand hover:underline">{t("models")} →</Link>
          </div>
        </>
      ) : null}
    </div>
  );
}
