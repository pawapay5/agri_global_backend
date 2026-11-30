"use client";
import { BadgeCheck, Building2, CircleDot, ExternalLink, FileText, Globe2, Plane, Share2, Ship, ShieldCheck, Truck, Upload } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { useFeedback, useProblemMessage } from "@/components/feedback/feedback";
import { Badge, Button, Card, CardTitle, FieldError, Input, Label, Skeleton } from "@/components/ui/primitives";
import { Link } from "@/i18n/navigation";
import type { S } from "@/lib/api/browser";
import { useBuyerVerification, useDocumentLink, useMakeOffer, useRespondOffer, useRevokeTracking, useSaveShipment, useSeller, useShareTracking, useSubmitBuyerVerification, useUploadOrderDocument } from "@/lib/api/market";
import type { TimelineEntry } from "@/lib/order-timeline";
import { useMe } from "@/lib/api/queries";
import { number, shortDate } from "@/lib/format";
import { countryName, sortedCountries } from "@/lib/world-countries";
import { isHttp, MAX_UPLOAD_MB, tooBig } from "./market-common";

export const INCOTERMS = ["EXW", "FCA", "FOB", "CIF", "DAP"] as const;
export type Incoterm = (typeof INCOTERMS)[number];
const EXPORT_DOCS = ["phytosanitary", "certificate_of_origin", "quality_certificate", "fumigation", "organic"] as const;
const ORDER_DOCS = ["commercial_invoice", "packing_list", "phytosanitary", "certificate_of_origin", "quality_certificate", "fumigation", "bill_of_lading", "airway_bill", "import_permit", "other"] as const;
const MODES = ["sea", "air", "road", "courier"] as const;
const DOC_ACCEPT = "application/pdf,image/jpeg,image/png,image/webp";
const DEC = /^\d+(\.\d+)?$/;

/** Terms where the seller pays freight and must quote it (mirrors the API). */
export const needsFreight = (t?: string | null) => t === "CIF" || t === "DAP";

function CountrySelect({ id, value, onChange, invalid }: { id: string; value: string; onChange: (v: string) => void; invalid?: boolean }) {
  const t = useTranslations("trade");
  const locale = useLocale();
  const list = useMemo(() => sortedCountries(locale), [locale]);
  return (
    <select id={id} value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={invalid} className="h-11 w-full rounded-xl border border-border bg-background px-3 text-sm">
      <option value="">{t("chooseCountry")}</option>
      {list.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
    </select>
  );
}

// ── Listing page: export terms, seller track record, quote request ──
export function ListingExport({ listing, viewerIsSeller }: { listing: S["Listing"]; viewerIsSeller: boolean }) {
  const t = useTranslations("trade");
  const locale = useLocale();
  const exp = listing.export;
  const seller = useSeller(listing.sellerId);
  const trust = seller.data?.trust;
  if (!exp) return null;
  return (
    <Card className="space-y-4">
      <div className="flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand/10 text-brand"><Globe2 aria-hidden className="size-5" /></span>
        <div><CardTitle className="text-base">{t("exportTitle")}</CardTitle><p className="text-sm text-muted-fg">{t("exportSub")}</p></div>
      </div>
      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        <div className="sm:col-span-2"><dt className="text-muted-fg">{t("terms")}</dt>
          <dd><ul className="mt-1 space-y-1">{exp.terms?.map((x) => <li key={x}><span className="font-semibold">{x}</span> <span className="text-muted-fg">· {t(`term_${x}`, { port: exp.port ?? "—" })}</span></li>)}</ul></dd></div>
        {exp.port ? <div><dt className="text-muted-fg">{t("port")}</dt><dd className="font-medium">{exp.port}</dd></div> : null}
        {exp.minQuantity ? <div><dt className="text-muted-fg">{t("minExport")}</dt><dd className="font-medium">{number(Number(exp.minQuantity), locale)} {listing.unit}</dd></div> : null}
        {exp.documents?.length ? <div className="sm:col-span-2"><dt className="text-muted-fg">{t("docsAvailable")}</dt>
          <dd className="mt-1 flex flex-wrap gap-1.5">{exp.documents.map((d) => <Badge key={d} tone="neutral">{t(`doc_${d}`)}</Badge>)}</dd></div> : null}
      </dl>
      <div className="rounded-xl border border-border p-3 text-sm">
        <p className="mb-1 flex items-center gap-1.5 font-semibold"><ShieldCheck aria-hidden className="size-4 text-brand" />{t("trackRecord")}</p>
        {seller.isPending ? <Skeleton className="h-10" /> : trust ? (
          <ul className="grid gap-1 sm:grid-cols-2">
            <li>{listing.seller?.verified ? <span className="inline-flex items-center gap-1"><BadgeCheck aria-hidden className="size-4 text-brand" />{t("idVerified")}</span> : t("notVerified")}</li>
            <li>{t("completedOrders", { n: trust.completedOrders ?? 0 })}</li>
            <li>{t("exportOrders", { n: trust.exportOrdersCompleted ?? 0 })}</li>
            <li>{trust.disputeRatePct == null ? t("disputeTooFew") : t("disputeRate", { pct: trust.disputeRatePct })}</li>
            <li className="text-muted-fg sm:col-span-2">{t("memberSince", { date: trust.memberSince ? shortDate(trust.memberSince, locale, { month: "long", year: "numeric" }) : "—" })}</li>
          </ul>
        ) : <p className="text-muted-fg">{t("noTrackRecord")}</p>}
        <p className="mt-2 text-xs text-muted-fg">{t("escrowNote")}</p>
      </div>
      {viewerIsSeller ? null : <QuoteRequest listing={listing} />}
    </Card>
  );
}

function QuoteRequest({ listing }: { listing: S["Listing"] }) {
  const t = useTranslations("trade");
  const me = useMe();
  const make = useMakeOffer();
  const fb = useFeedback();
  const problem = useProblemMessage();
  const exp = listing.export!;
  const terms = (exp.terms ?? []) as Incoterm[];
  const [v, setV] = useState({ incoterm: terms[0] ?? "FOB", destinationCountry: me.data?.residenceCountry && me.data.residenceCountry !== "GH" ? me.data.residenceCountry : "", destinationPort: "",
    quantity: exp.minQuantity ?? listing.minOrderQty ?? "", pricePerUnit: listing.pricePerUnit ?? "", note: "" });
  const [err, setErr] = useState<Record<string, string>>({});
  if (!me.data) return <p className="text-sm"><Link href="/login" className="font-semibold text-brand hover:underline">{t("signInToQuote")}</Link></p>;
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const bad: Record<string, string> = {};
    if (!DEC.test(v.quantity) || Number(v.quantity) <= 0) bad.quantity = t("numberRequired");
    else if (exp.minQuantity && Number(v.quantity) < Number(exp.minQuantity)) bad.quantity = t("belowMin", { min: exp.minQuantity, unit: listing.unit ?? "" });
    if (!DEC.test(v.pricePerUnit) || Number(v.pricePerUnit) <= 0) bad.pricePerUnit = t("numberRequired");
    if (needsFreight(v.incoterm) && !v.destinationCountry) bad.destinationCountry = t("destinationRequired");
    setErr(bad);
    const first = Object.keys(bad)[0];
    if (first) { document.getElementById(`q-${first}`)?.focus(); return; }
    make.mutate({ listingId: listing.id!, body: { quantity: v.quantity, pricePerUnit: v.pricePerUnit, incoterm: v.incoterm, ...(v.destinationCountry ? { destinationCountry: v.destinationCountry } : {}),
      ...(v.destinationPort.trim() ? { destinationPort: v.destinationPort.trim() } : {}), ...(v.note.trim() ? { note: v.note.trim() } : {}) } }, {
      onSuccess: () => fb.success(needsFreight(v.incoterm) ? t("quoteSentFreight") : t("quoteSent")), onError: (x) => fb.error(problem(x as never)),
    });
  };
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setV((o) => ({ ...o, [k]: e.target.value }));
  return (
    <form onSubmit={submit} noValidate className="grid gap-3 border-t border-border pt-4 sm:grid-cols-2">
      <p className="font-semibold sm:col-span-2">{t("requestQuote")}</p>
      <div className="space-y-1"><Label htmlFor="q-incoterm">{t("terms")}</Label>
        <select id="q-incoterm" value={v.incoterm} onChange={set("incoterm")} className="h-11 w-full rounded-xl border border-border bg-background px-3 text-sm">{terms.map((x) => <option key={x} value={x}>{x}</option>)}</select>
        <p className="text-xs text-muted-fg">{t(`term_${v.incoterm}`, { port: exp.port ?? "—" })}</p></div>
      <div className="space-y-1"><Label htmlFor="q-destinationCountry">{t("destination")}</Label>
        <CountrySelect id="q-destinationCountry" value={v.destinationCountry} onChange={(c) => setV((o) => ({ ...o, destinationCountry: c }))} invalid={Boolean(err.destinationCountry)} />
        <FieldError>{err.destinationCountry}</FieldError></div>
      <div className="space-y-1"><Label htmlFor="q-destinationPort">{t("destinationPort")}</Label><Input id="q-destinationPort" value={v.destinationPort} onChange={set("destinationPort")} maxLength={80} placeholder={t("portExample")} /></div>
      <div className="space-y-1"><Label htmlFor="q-quantity">{t("quantity", { unit: listing.unit ?? "" })}</Label><Input id="q-quantity" inputMode="decimal" value={v.quantity} onChange={set("quantity")} aria-invalid={Boolean(err.quantity)} /><FieldError>{err.quantity}</FieldError></div>
      <div className="space-y-1"><Label htmlFor="q-pricePerUnit">{t("yourPrice", { currency: listing.currency ?? "", unit: listing.unit ?? "" })}</Label><Input id="q-pricePerUnit" inputMode="decimal" value={v.pricePerUnit} onChange={set("pricePerUnit")} aria-invalid={Boolean(err.pricePerUnit)} /><FieldError>{err.pricePerUnit}</FieldError></div>
      <div className="space-y-1 sm:col-span-2"><Label htmlFor="q-note">{t("noteForSeller")}</Label><textarea id="q-note" rows={2} maxLength={1000} value={v.note} onChange={set("note")} className="w-full rounded-xl border border-border bg-background p-3 text-sm" placeholder={t("notePlaceholder")} /></div>
      <div className="sm:col-span-2"><Button type="submit" disabled={make.isPending}>{t("sendRequest")}</Button></div>
    </form>
  );
}

// ── Listing editor: export settings ──
export type ExportDraft = { enabled: boolean; terms: Incoterm[]; port: string; documents: string[]; minQuantity: string };
export const exportDraftFrom = (e?: S["Listing"]["export"]): ExportDraft =>
  ({ enabled: Boolean(e?.terms?.length), terms: (e?.terms ?? []) as Incoterm[], port: e?.port ?? "", documents: e?.documents ?? [], minQuantity: e?.minQuantity ?? "" });
/** What the API needs, or the problem to show (exported for tests). */
export function exportPayload(d: ExportDraft): { ok: true; value: S["ExportTerms"] | null } | { ok: false; field: "terms" | "port" | "minQuantity" } {
  if (!d.enabled) return { ok: true, value: null };
  if (!d.terms.length) return { ok: false, field: "terms" };
  if (d.terms.some((x) => x === "FOB" || x === "CIF") && !d.port.trim()) return { ok: false, field: "port" };
  if (d.minQuantity && !DEC.test(d.minQuantity)) return { ok: false, field: "minQuantity" };
  return { ok: true, value: { terms: d.terms, port: d.port.trim() || null, documents: d.documents as S["ExportTerms"]["documents"], minQuantity: d.minQuantity || null } };
}

export function ExportEditor({ value, onChange, error }: { value: ExportDraft; onChange: (v: ExportDraft) => void; error?: string | null }) {
  const t = useTranslations("trade");
  const toggle = <T extends string>(list: T[], x: T) => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x]);
  return (
    <fieldset className="space-y-3 rounded-2xl border border-border p-4">
      <legend className="px-1 text-sm font-semibold">{t("exportTitle")}</legend>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={value.enabled} onChange={(e) => onChange({ ...value, enabled: e.target.checked })} className="accent-[var(--brand)]" />{t("offerExport")}</label>
      {value.enabled ? (
        <>
          <div role="group" aria-label={t("terms")} className="space-y-1.5">
            {INCOTERMS.map((x) => (
              <label key={x} className="flex items-start gap-2 text-sm"><input type="checkbox" checked={value.terms.includes(x)} onChange={() => onChange({ ...value, terms: toggle(value.terms, x) })} className="mt-1 accent-[var(--brand)]" />
                <span><span className="font-semibold">{x}</span> <span className="text-muted-fg">· {t(`term_${x}`, { port: value.port || t("yourPort") })}</span></span></label>
            ))}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1"><Label htmlFor="ex-port">{t("port")}</Label><Input id="ex-port" value={value.port} onChange={(e) => onChange({ ...value, port: e.target.value })} maxLength={80} placeholder="Tema" /></div>
            <div className="space-y-1"><Label htmlFor="ex-min">{t("minExport")}</Label><Input id="ex-min" inputMode="decimal" value={value.minQuantity} onChange={(e) => onChange({ ...value, minQuantity: e.target.value })} /></div>
          </div>
          <div role="group" aria-label={t("docsAvailable")} className="flex flex-wrap gap-3">
            {EXPORT_DOCS.map((d) => <label key={d} className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={value.documents.includes(d)} onChange={() => onChange({ ...value, documents: toggle(value.documents, d) })} className="accent-[var(--brand)]" />{t(`doc_${d}`)}</label>)}
          </div>
          <FieldError>{error}</FieldError>
        </>
      ) : null}
    </fieldset>
  );
}

// ── Offers: export terms and the seller's freight quote ──
export function OfferExport({ offer, viewerIsSeller }: { offer: S["Offer"]; viewerIsSeller: boolean }) {
  const t = useTranslations("trade");
  const locale = useLocale();
  const e = offer.export;
  if (!e) return null;
  return (
    <div className="space-y-2 rounded-xl bg-muted/50 p-3 text-sm">
      <p className="flex flex-wrap items-center gap-2"><Globe2 aria-hidden className="size-4 text-brand" /><span className="font-semibold">{e.incoterm}</span>
        {e.destinationCountry ? <span>→ {countryName(e.destinationCountry, locale)}{e.destinationPort ? `, ${e.destinationPort}` : ""}</span> : null}</p>
      {e.freight != null ? <p>{t("freightQuoted", { amount: e.freight })}{e.leadTimeDays != null ? ` · ${t("leadTime", { n: e.leadTimeDays })}` : ""}</p> : null}
      {e.note ? <p className="text-muted-fg">“{e.note}”</p> : null}
      {e.freightNeeded && !viewerIsSeller ? <p className="text-muted-fg">{t("awaitingFreight")}</p> : null}
      {viewerIsSeller && offer.status === "open" && offer.fromUserId !== offer.sellerId && needsFreight(e.incoterm) ? <FreightQuote offer={offer} /> : null}
    </div>
  );
}

function FreightQuote({ offer }: { offer: S["Offer"] }) {
  const t = useTranslations("trade");
  const respond = useRespondOffer();
  const fb = useFeedback();
  const problem = useProblemMessage();
  const [price, setPrice] = useState(offer.pricePerUnit ?? "");
  const [freight, setFreight] = useState("");
  const [lead, setLead] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!DEC.test(price) || !DEC.test(freight)) { setErr(t("freightRequired")); return; }
    setErr(null);
    respond.mutate({ id: offer.id!, body: { action: "counter", pricePerUnit: price, freight, ...(lead ? { leadTimeDays: Number(lead) } : {}) } }, {
      onSuccess: () => fb.success(t("freightSent")), onError: (x) => fb.error(problem(x as never)),
    });
  };
  return (
    <form onSubmit={submit} noValidate className="grid gap-2 sm:grid-cols-3">
      <div className="space-y-1"><Label htmlFor={`fq-p-${offer.id}`}>{t("pricePerUnit")}</Label><Input id={`fq-p-${offer.id}`} inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} /></div>
      <div className="space-y-1"><Label htmlFor={`fq-f-${offer.id}`}>{t("freightTotal")}</Label><Input id={`fq-f-${offer.id}`} inputMode="decimal" value={freight} onChange={(e) => setFreight(e.target.value)} aria-invalid={Boolean(err)} /></div>
      <div className="space-y-1"><Label htmlFor={`fq-l-${offer.id}`}>{t("leadTimeDays")}</Label><Input id={`fq-l-${offer.id}`} inputMode="numeric" value={lead} onChange={(e) => setLead(e.target.value.replace(/\D/g, "").slice(0, 3))} /></div>
      <FieldError>{err}</FieldError>
      <div className="sm:col-span-3"><Button type="submit" size="sm" disabled={respond.isPending}>{t("sendFreight")}</Button></div>
    </form>
  );
}

// ── Order page: trade summary, shipment, documents, who you're dealing with ──
const MODE_ICON = { sea: Ship, air: Plane, road: Truck, courier: Truck } as const;

export function OrderTrade({ order, role }: { order: S["Order"]; role: "buyer" | "seller" | "admin" | null }) {
  const t = useTranslations("trade");
  const locale = useLocale();
  const tr = order.trade;
  const exportOrder = tr?.type === "export";
  const canShip = role !== "buyer" && ["accepted", "in_transit", "delivered"].includes(order.status ?? "");
  return (
    <div className="space-y-4">
      {exportOrder ? (
        <Card className="space-y-1">
          <CardTitle className="flex items-center gap-2 text-base"><Globe2 aria-hidden className="size-5 text-brand" />{t("internationalOrder")}</CardTitle>
          <p className="text-sm"><span className="font-semibold">{tr?.incoterm}</span> · {t(`term_${tr?.incoterm ?? "FOB"}`, { port: tr?.destinationPort ?? "—" })}</p>
          {tr?.destinationCountry ? <p className="text-sm text-muted-fg">{t("shipsTo", { place: `${countryName(tr.destinationCountry, locale)}${tr.destinationPort ? `, ${tr.destinationPort}` : ""}` })}</p> : null}
        </Card>
      ) : null}
      {order.shipment || canShip ? <ShipmentCard order={order} editable={canShip} /> : null}
      {order.status !== "pending_payment" && order.status !== "cancelled" ? <Documents order={order} canUpload={role !== null} /> : null}
      {role !== "buyer" && order.buyer ? <BuyerTrust buyer={order.buyer} /> : null}
      {role ? <ShareTracking order={order} /> : null}
    </div>
  );
}

function ShipmentCard({ order, editable }: { order: S["Order"]; editable: boolean }) {
  const t = useTranslations("trade");
  const locale = useLocale();
  const s = order.shipment;
  const [editing, setEditing] = useState(false);
  const Icon = s ? MODE_ICON[s.mode as keyof typeof MODE_ICON] ?? Truck : Truck;
  return (
    <Card className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <CardTitle className="flex items-center gap-2 text-base"><Icon aria-hidden className="size-5 text-brand" />{t("shipment")}</CardTitle>
        {editable && s && !editing ? <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>{t("updateShipment")}</Button> : null}
      </div>
      {s && !editing ? (
        <dl className="grid gap-2 text-sm sm:grid-cols-2">
          <div><dt className="text-muted-fg">{t("carrier")}</dt><dd className="font-medium">{s.carrier} · {t(`mode_${s.mode}`)}</dd></div>
          <div><dt className="text-muted-fg">{t("trackingNumber")}</dt><dd className="font-mono font-medium">{s.trackingNumber}
            {s.trackingUrl && isHttp(s.trackingUrl) ? <a href={s.trackingUrl} target="_blank" rel="noopener noreferrer" className="ms-2 inline-flex items-center gap-1 font-sans text-brand hover:underline">{t("trackOnCarrier")}<ExternalLink aria-hidden className="size-3.5" /></a> : null}</dd></div>
          {s.departedAt ? <div><dt className="text-muted-fg">{t("departed")}</dt><dd>{shortDate(s.departedAt, locale, { day: "numeric", month: "short", year: "numeric" })}</dd></div> : null}
          {s.eta ? <div><dt className="text-muted-fg">{t("eta")}</dt><dd className="font-medium">{shortDate(s.eta, locale, { day: "numeric", month: "short", year: "numeric" })}</dd></div> : null}
        </dl>
      ) : editable ? <ShipmentForm order={order} onDone={() => setEditing(false)} /> : <p className="text-sm text-muted-fg">{t("noShipment")}</p>}
    </Card>
  );
}

function ShipmentForm({ order, onDone }: { order: S["Order"]; onDone: () => void }) {
  const t = useTranslations("trade");
  const save = useSaveShipment(order.id!);
  const fb = useFeedback();
  const problem = useProblemMessage();
  const s = order.shipment;
  const [v, setV] = useState({ mode: (s?.mode ?? (order.trade?.type === "export" ? "sea" : "road")) as (typeof MODES)[number], carrier: s?.carrier ?? "", trackingNumber: s?.trackingNumber ?? "",
    trackingUrl: s?.trackingUrl ?? "", departedAt: s?.departedAt ?? "", eta: s?.eta ?? "" });
  const [err, setErr] = useState<Record<string, string>>({});
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setV((o) => ({ ...o, [k]: e.target.value }));
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const bad: Record<string, string> = {};
    if (v.carrier.trim().length < 2) bad.carrier = t("required");
    if (v.trackingNumber.trim().length < 2) bad.trackingNumber = t("required");
    if (v.trackingUrl.trim() && !isHttp(v.trackingUrl.trim())) bad.trackingUrl = t("urlInvalid");
    if (v.departedAt && v.eta && v.eta < v.departedAt) bad.eta = t("etaBeforeDeparture");
    setErr(bad);
    const first = Object.keys(bad)[0];
    if (first) { document.getElementById(`sh-${first}`)?.focus(); return; }
    save.mutate({ mode: v.mode, carrier: v.carrier.trim(), trackingNumber: v.trackingNumber.trim(), ...(v.trackingUrl.trim() ? { trackingUrl: v.trackingUrl.trim() } : {}),
      ...(v.departedAt ? { departedAt: v.departedAt } : {}), ...(v.eta ? { eta: v.eta } : {}) }, { onSuccess: () => { fb.success(t("shipmentSaved")); onDone(); }, onError: (x) => fb.error(problem(x as never)) });
  };
  const f = (k: "carrier" | "trackingNumber" | "trackingUrl" | "departedAt" | "eta", type = "text") => (
    <div className="space-y-1"><Label htmlFor={`sh-${k}`}>{t(k === "trackingUrl" ? "trackingUrlOptional" : k === "departedAt" ? "departed" : k)}</Label>
      <Input id={`sh-${k}`} type={type} value={v[k]} onChange={set(k)} aria-invalid={Boolean(err[k])} maxLength={k === "trackingUrl" ? 500 : 80} /><FieldError>{err[k]}</FieldError></div>
  );
  return (
    <form onSubmit={submit} noValidate className="grid gap-3 sm:grid-cols-2">
      <div className="space-y-1"><Label htmlFor="sh-mode">{t("mode")}</Label>
        <select id="sh-mode" value={v.mode} onChange={set("mode")} className="h-11 w-full rounded-xl border border-border bg-background px-3 text-sm">{MODES.map((m) => <option key={m} value={m}>{t(`mode_${m}`)}</option>)}</select></div>
      {f("carrier")}{f("trackingNumber")}{f("trackingUrl", "url")}{f("departedAt", "date")}{f("eta", "date")}
      <p className="text-xs text-muted-fg sm:col-span-2">{t("shipmentHint")}</p>
      <div className="sm:col-span-2"><Button type="submit" disabled={save.isPending}>{t("saveShipment")}</Button></div>
    </form>
  );
}

function Documents({ order, canUpload }: { order: S["Order"]; canUpload: boolean }) {
  const t = useTranslations("trade");
  const locale = useLocale();
  const link = useDocumentLink();
  const upload = useUploadOrderDocument(order.id!);
  const fb = useFeedback();
  const problem = useProblemMessage();
  const [kind, setKind] = useState<(typeof ORDER_DOCS)[number]>(order.trade?.type === "export" ? "commercial_invoice" : "other");
  const [file, setFile] = useState<File | undefined>();
  const [err, setErr] = useState<string | null>(null);
  const docs = order.documents ?? [];
  const open = (docId: string) => link.mutate({ orderId: order.id!, docId }, {
    onSuccess: (r) => { if (r && isHttp(r.url)) window.open(r.url, "_blank", "noopener,noreferrer"); }, onError: (x) => fb.error(problem(x as never)),
  });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) { setErr(t("fileRequired")); return; }
    if (tooBig(file)) { setErr(t("fileTooBig", { mb: MAX_UPLOAD_MB })); return; }
    setErr(null);
    upload.mutate({ kind, file }, { onSuccess: () => { setFile(undefined); fb.success(t("documentAdded")); }, onError: (x) => fb.error(problem(x as never)) });
  };
  return (
    <Card className="space-y-3">
      <CardTitle className="flex items-center gap-2 text-base"><FileText aria-hidden className="size-5 text-brand" />{t("documents")}</CardTitle>
      {docs.length ? (
        <ul className="divide-y divide-border text-sm">
          {docs.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center gap-2 py-2">
              <span className="flex-1"><span className="font-medium">{t(`odoc_${d.kind}`)}</span> <span className="text-muted-fg">· {d.fileName} · {t(`by_${d.uploadedBy}`)} · {shortDate(d.createdAt!, locale)}</span></span>
              <Button size="sm" variant="outline" onClick={() => open(d.id!)} disabled={link.isPending}>{t("open")}</Button>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-muted-fg">{t("noDocuments")}</p>}
      {canUpload ? (
        <form onSubmit={submit} noValidate className="flex flex-wrap items-end gap-2 border-t border-border pt-3">
          <div className="space-y-1"><Label htmlFor={`doc-kind-${order.id}`}>{t("documentType")}</Label>
            <select id={`doc-kind-${order.id}`} value={kind} onChange={(e) => setKind(e.target.value as (typeof ORDER_DOCS)[number])} className="h-10 rounded-xl border border-border bg-background px-2 text-sm">
              {ORDER_DOCS.map((d) => <option key={d} value={d}>{t(`odoc_${d}`)}</option>)}</select></div>
          <div className="space-y-1"><Label htmlFor={`doc-file-${order.id}`}>{t("file")}</Label><input id={`doc-file-${order.id}`} type="file" accept={DOC_ACCEPT} onChange={(e) => setFile(e.target.files?.[0])} className="block text-sm" /></div>
          <Button type="submit" size="sm" variant="outline" disabled={upload.isPending}><Upload aria-hidden className="size-4" />{t("upload")}</Button>
          <FieldError>{err}</FieldError>
        </form>
      ) : null}
    </Card>
  );
}

function BuyerTrust({ buyer }: { buyer: NonNullable<S["Order"]["buyer"]> }) {
  const t = useTranslations("trade");
  const locale = useLocale();
  return (
    <Card className="space-y-2 text-sm">
      <CardTitle className="flex items-center gap-2 text-base"><Building2 aria-hidden className="size-5 text-brand" />{t("aboutBuyer")}</CardTitle>
      <p className="font-medium">{buyer.name ?? "—"}{buyer.country ? <span className="ms-1 font-normal text-muted-fg">· {countryName(buyer.country, locale)}</span> : null}</p>
      {buyer.business ? <p className="inline-flex items-center gap-1.5"><BadgeCheck aria-hidden className="size-4 text-brand" />{t("verifiedBusiness", { company: buyer.business.company ?? "", country: buyer.business.country ? countryName(buyer.business.country, locale) : "" })}</p>
        : <p className="text-muted-fg">{t("businessNotVerified")}</p>}
      <p className="text-muted-fg">{t("buyerHistory", { n: buyer.completedOrders ?? 0, date: buyer.memberSince ? shortDate(buyer.memberSince, locale, { month: "long", year: "numeric" }) : "—" })}</p>
    </Card>
  );
}

// ── /app/settings/business: the buyer business check ──
export function BusinessVerification() {
  const t = useTranslations("trade");
  const me = useMe();
  const v = useBuyerVerification();
  const submit = useSubmitBuyerVerification();
  const fb = useFeedback();
  const problem = useProblemMessage();
  const [f, setF] = useState({ companyName: "", registrationNumber: "", companyCountry: me.data?.residenceCountry ?? "", website: "", importLicence: "" });
  const [reg, setReg] = useState<File | undefined>();
  const [lic, setLic] = useState<File | undefined>();
  const [err, setErr] = useState<Record<string, string>>({});
  if (v.isPending) return <Skeleton className="h-96" />;
  const status = v.data?.status ?? "none";
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF((o) => ({ ...o, [k]: e.target.value }));
  const send = (e: React.FormEvent) => {
    e.preventDefault();
    const bad: Record<string, string> = {};
    if (f.companyName.trim().length < 2) bad.companyName = t("required");
    if (f.registrationNumber.trim().length < 2) bad.registrationNumber = t("required");
    if (!f.companyCountry) bad.companyCountry = t("required");
    if (f.website.trim() && !isHttp(f.website.trim())) bad.website = t("urlInvalid");
    if (!reg) bad.registrationDoc = t("fileRequired");
    else if (tooBig(reg) || (lic && tooBig(lic))) bad.registrationDoc = t("fileTooBig", { mb: MAX_UPLOAD_MB });
    setErr(bad);
    const first = Object.keys(bad)[0];
    if (first) { document.getElementById(`bv-${first}`)?.focus(); return; }
    submit.mutate({ companyName: f.companyName.trim(), registrationNumber: f.registrationNumber.trim(), companyCountry: f.companyCountry, registrationDoc: reg!,
      ...(f.website.trim() ? { website: f.website.trim() } : {}), ...(f.importLicence.trim() ? { importLicence: f.importLicence.trim() } : {}), ...(lic ? { licenceDoc: lic } : {}) },
      { onSuccess: () => fb.success(t("businessSent")), onError: (x) => fb.error(problem(x as never)) });
  };
  const field = (k: "companyName" | "registrationNumber" | "website" | "importLicence") => (
    <div className="space-y-1"><Label htmlFor={`bv-${k}`}>{t(`bv_${k}`)}</Label><Input id={`bv-${k}`} value={f[k]} onChange={set(k)} aria-invalid={Boolean(err[k])} maxLength={k === "website" ? 300 : 160} /><FieldError>{err[k]}</FieldError></div>
  );
  return (
    <div className="max-w-3xl space-y-5">
      <div><h1 className="text-2xl font-bold">{t("businessTitle")}</h1><p className="mt-1 text-sm text-muted-fg">{t("businessIntro")}</p></div>
      {status === "verified" ? <Card className="flex items-center gap-2 text-sm font-medium"><BadgeCheck aria-hidden className="size-5 text-brand" />{t("businessVerified", { company: v.data?.companyName ?? "" })}</Card>
        : status === "pending" ? <Card role="status" className="bg-info text-sm">{t("businessPending")}</Card> : (
        <Card className="space-y-4">
          {status === "rejected" && v.data?.rejectionReason ? <div role="alert" className="rounded-xl border border-down/40 bg-down/10 p-3 text-sm"><p className="font-semibold">{t("businessRejected")}</p><p>{v.data.rejectionReason}</p></div> : null}
          <form onSubmit={send} noValidate className="grid gap-3 sm:grid-cols-2">
            {field("companyName")}{field("registrationNumber")}
            <div className="space-y-1"><Label htmlFor="bv-companyCountry">{t("bv_companyCountry")}</Label><CountrySelect id="bv-companyCountry" value={f.companyCountry} onChange={(c) => setF((o) => ({ ...o, companyCountry: c }))} invalid={Boolean(err.companyCountry)} /><FieldError>{err.companyCountry}</FieldError></div>
            {field("website")}{field("importLicence")}
            <div className="space-y-1"><Label htmlFor="bv-registrationDoc">{t("bv_registrationDoc")}</Label><input id="bv-registrationDoc" type="file" accept={DOC_ACCEPT} onChange={(e) => setReg(e.target.files?.[0])} className="block text-sm" /><FieldError>{err.registrationDoc}</FieldError></div>
            <div className="space-y-1"><Label htmlFor="bv-licenceDoc">{t("bv_licenceDoc")}</Label><input id="bv-licenceDoc" type="file" accept={DOC_ACCEPT} onChange={(e) => setLic(e.target.files?.[0])} className="block text-sm" /></div>
            <p className="text-xs text-muted-fg sm:col-span-2">{t("businessPrivacy")}</p>
            <div className="sm:col-span-2"><Button type="submit" disabled={submit.isPending}>{status === "rejected" ? t("sendAgain") : t("sendForCheck")}</Button></div>
          </form>
        </Card>
      )}
    </div>
  );
}



// ── Timeline (order page and shared tracking page) ──
const ENTRY_ICON = { status: CircleDot, shipment: Ship, document: FileText } as const;

/** Status changes, shipment updates and documents in one list, newest last. */
export function OrderTimeline({ entries }: { entries: TimelineEntry[] }) {
  const t = useTranslations("trade");
  const tm = useTranslations("mp");
  const locale = useLocale();
  if (!entries.length) return <p className="text-sm text-muted-fg">{t("noUpdates")}</p>;
  return (
    <ol className="space-y-3 border-s-2 border-border ps-4 text-sm">
      {entries.map((e, i) => {
        const Icon = ENTRY_ICON[e.kind];
        return (
          <li key={i} className="relative">
            <span aria-hidden className="absolute -start-[25px] top-0.5 flex size-4 items-center justify-center rounded-full bg-card text-brand"><Icon className="size-3.5" /></span>
            <p className="font-medium">
              {e.kind === "status" ? (tm.has(`status_${e.status}`) ? tm(`status_${e.status}` as "status_in_transit") : e.status.replace(/_/g, " "))
                : e.kind === "shipment" ? t("tlShipment", { carrier: e.carrier, number: e.trackingNumber })
                : t("tlDocument", { kind: t(`odoc_${e.documentKind}` as "odoc_other") })}
            </p>
            {e.kind === "shipment" && e.eta ? <p className="text-muted-fg">{t("tlEta", { date: shortDate(e.eta, locale, { day: "numeric", month: "short", year: "numeric" }) })}</p> : null}
            {e.kind === "shipment" && e.note ? <p className="text-muted-fg">“{e.note}”</p> : null}
            {e.kind === "status" && e.reason ? <p className="text-muted-fg">{e.reason}</p> : null}
            <time dateTime={e.at} className="text-xs text-muted-fg">{new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(e.at))}</time>
          </li>
        );
      })}
    </ol>
  );
}

// ── Share a read-only tracking link ──
export function ShareTracking({ order }: { order: S["Order"] }) {
  const t = useTranslations("trade");
  const share = useShareTracking(order.id!);
  const revoke = useRevokeTracking(order.id!);
  const fb = useFeedback();
  const problem = useProblemMessage();
  const locale = useLocale();
  const path = order.trackingPath ?? null;
  const url = path && typeof window !== "undefined" ? `${window.location.origin}/${locale}${path}` : null;
  if (["pending_payment", "cancelled"].includes(order.status ?? "")) return null;
  const copy = async () => {
    if (!url) return;
    try { await navigator.clipboard.writeText(url); fb.success(t("linkCopied")); } catch { fb.error(t("copyFailed")); }
  };
  const stop = async () => {
    if (!(await fb.confirm({ title: t("stopSharingTitle"), description: t("stopSharingBody"), confirmLabel: t("stopSharing"), destructive: true }))) return;
    revoke.mutate(undefined, { onSuccess: () => fb.success(t("sharingStopped")), onError: (x) => fb.error(problem(x as never)) });
  };
  return (
    <Card className="space-y-2 text-sm">
      <CardTitle className="flex items-center gap-2 text-base"><Share2 aria-hidden className="size-5 text-brand" />{t("shareTitle")}</CardTitle>
      <p className="text-muted-fg">{t("shareBody")}</p>
      {url ? (
        <>
          <Label htmlFor={`share-${order.id}`} className="sr-only">{t("shareTitle")}</Label>
          <Input id={`share-${order.id}`} readOnly value={url} onFocus={(e) => e.currentTarget.select()} className="font-mono text-xs" />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => void copy()}>{t("copyLink")}</Button>
            <Button size="sm" variant="ghost" className="text-down" onClick={() => void stop()} disabled={revoke.isPending}>{t("stopSharing")}</Button>
          </div>
        </>
      ) : (
        <Button size="sm" variant="outline" onClick={() => share.mutate(undefined, { onError: (x) => fb.error(problem(x as never)) })} disabled={share.isPending}>{t("createLink")}</Button>
      )}
    </Card>
  );
}
