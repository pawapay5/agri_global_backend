"use client";
import { Building2, ExternalLink, FileText } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { parseAsStringLiteral, useQueryState } from "nuqs";
import { useState } from "react";
import { EmptyState } from "@/components/agri/empty-state";
import { RangeTabs } from "@/components/agri/range-tabs";
import { useFeedback, useProblemMessage } from "@/components/feedback/feedback";
import { Badge, Button, Card, FieldError, Label, Skeleton } from "@/components/ui/primitives";
import { useBuyerDecision, useBuyerQueue } from "@/lib/api/admin";
import type { S } from "@/lib/api/browser";
import { relativeTime } from "@/lib/format";
import { countryName } from "@/lib/world-countries";
import { isHttp } from "./market-common";

const STATUSES = ["pending", "verified", "rejected"] as const;
const TONE = { pending: "forecast", verified: "up", rejected: "down" } as const;

/** /admin/buyers: business checks from buyers who want to place large (often export) orders. */
export function BuyerApprovals() {
  const t = useTranslations("adm");
  const [status, setStatus] = useQueryState("status", parseAsStringLiteral(STATUSES).withDefault("pending"));
  const q = useBuyerQueue(status);
  const items = q.data?.data ?? [];
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold">{t("buyerApprovals")}</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-fg">{t("buyerIntro")}</p>
      </div>
      <RangeTabs size="sm" label={t("status")} value={status} onChange={(v) => setStatus(v === "pending" ? null : v)} options={STATUSES.map((s) => ({ value: s, label: t(`kyc_${s}`) }))} />
      {q.isPending ? <Skeleton className="h-72" /> : q.isError ? <EmptyState title={t("noRows")} /> : !items.length ? (
        <EmptyState icon={Building2} title={status === "pending" ? t("kycNoneWaiting") : t("noRows")} />
      ) : (
        <ul className="space-y-4">{items.map((a) => <li key={a.userId}><Application a={a} minutes={Math.round((q.data?.linksExpireInSeconds ?? 300) / 60)} /></li>)}</ul>
      )}
    </div>
  );
}

function Application({ a, minutes }: { a: S["BuyerApplication"]; minutes: number }) {
  const t = useTranslations("adm");
  const locale = useLocale();
  const decide = useBuyerDecision();
  const fb = useFeedback();
  const problem = useProblemMessage();
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const approve = async () => {
    if (!(await fb.confirm({ title: t("buyerApproveTitle", { name: a.companyName }), description: t("buyerApproveBody"), confirmLabel: t("approve") }))) return;
    decide.mutate({ userId: a.userId, decision: "approve" }, { onSuccess: () => fb.success(t("kycApproved", { name: a.companyName })), onError: (x) => fb.error(problem(x as never)) });
  };
  const reject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (reason.trim().length < 5) { setErr(t("kycReasonRequired")); document.getElementById(`br-${a.userId}`)?.focus(); return; }
    setErr(null);
    if (!(await fb.confirm({ title: t("kycRejectTitle", { name: a.companyName }), description: t("kycRejectBody"), confirmLabel: t("reject"), destructive: true }))) return;
    decide.mutate({ userId: a.userId, decision: "reject", reason: reason.trim().slice(0, 500) }, { onSuccess: () => fb.success(t("kycRejected", { name: a.companyName })), onError: (x) => fb.error(problem(x as never)) });
  };
  const doc = (url: string | null | undefined, label: string) => url && isHttp(url) ? (
    <a href={url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-sm hover:bg-muted">
      <FileText aria-hidden className="size-4" />{label}<ExternalLink aria-hidden className="size-3.5" /></a>
  ) : null;
  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold">{a.companyName} <span className="text-sm font-normal text-muted-fg">· {countryName(a.companyCountry, locale)}</span></p>
          <p className="text-sm text-muted-fg">{[a.fullName, a.email, a.phone, a.residence ? countryName(a.residence, locale) : null].filter(Boolean).join(" · ")}</p>
        </div>
        <div className="flex flex-col items-end gap-1 text-xs text-muted-fg">
          <Badge tone={TONE[a.status]}>{t(`kyc_${a.status}`)}</Badge>
          <span>{t("kycSubmitted", { when: relativeTime(a.submittedAt, locale) })}</span>
        </div>
      </div>
      <dl className="grid gap-2 text-sm sm:grid-cols-3">
        <div><dt className="text-muted-fg">{t("registrationNumber")}</dt><dd className="font-mono">{a.registrationNumber}</dd></div>
        <div><dt className="text-muted-fg">{t("importLicence")}</dt><dd className="font-mono">{a.importLicence ?? "—"}</dd></div>
        <div><dt className="text-muted-fg">{t("website")}</dt><dd>{a.website && isHttp(a.website) ? <a href={a.website} target="_blank" rel="noopener noreferrer" className="text-brand hover:underline">{new URL(a.website).hostname}</a> : "—"}</dd></div>
      </dl>
      <div className="flex flex-wrap gap-2">{doc(a.registrationDocUrl, t("registrationDoc"))}{doc(a.licenceDocUrl, t("licenceDoc"))}</div>
      <p className="text-xs text-muted-fg">{t("kycLinksExpire", { min: minutes })}</p>
      {a.status === "rejected" && a.rejectionReason ? <p className="rounded-xl bg-muted p-3 text-sm"><span className="font-semibold">{t("rejectReason")}:</span> {a.rejectionReason}</p> : null}
      {a.status === "pending" ? (rejecting ? (
        <form onSubmit={(e) => void reject(e)} noValidate className="space-y-2">
          <Label htmlFor={`br-${a.userId}`}>{t("kycReasonLabel")}</Label>
          <textarea id={`br-${a.userId}`} rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} aria-invalid={Boolean(err)} className="w-full rounded-xl border border-border bg-background p-3 text-sm" />
          <FieldError>{err}</FieldError>
          <div className="flex gap-2"><Button type="submit" variant="danger" disabled={decide.isPending}>{t("reject")}</Button><Button type="button" variant="ghost" onClick={() => setRejecting(false)}>{t("cancel")}</Button></div>
        </form>
      ) : (
        <div className="flex gap-2"><Button onClick={() => void approve()} disabled={decide.isPending}>{t("approve")}</Button><Button variant="outline" onClick={() => setRejecting(true)}>{t("reject")}</Button></div>
      )) : null}
    </Card>
  );
}
