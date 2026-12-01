"use client";
import { Code2, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Dialog } from "radix-ui";
import { useState, type ReactNode } from "react";
import { useFeedback, useProblemMessage } from "@/components/feedback/feedback";
import { Button, FieldError, Input, Label } from "@/components/ui/primitives";
import { field, useCountries, useTableMutations, type AdminTable, type Row } from "@/lib/api/admin";
import { useCommodities, useRegions } from "@/lib/api/queries";
import { pick } from "@/lib/utils";

export const PROGRAMME_KINDS = ["government_programme", "grant", "subsidy", "loan", "insurance"] as const;
export const TRAINING_KINDS = ["article", "event", "video", "course"] as const;
export const STATUSES = ["draft", "published", "archived"] as const;

type L = Record<string, string>;
type Pair = { en: string; fr: string };

const loc = (base: L | undefined, p: Pair): L => {
  const out: L = { ...(base ?? {}) };
  if (p.en.trim()) out.en = p.en.trim(); else delete out.en;
  if (p.fr.trim()) out.fr = p.fr.trim(); else delete out.fr;
  return out;
};
const pair = (m: L | undefined): Pair => ({ en: m?.en ?? "", fr: m?.fr ?? "" });
const isUrl = (u: string) => /^https?:\/\/[^\s/]+\.[^\s]+$/i.test(u.trim());

/** ISO time <-> the value of an <input type="datetime-local"> in the browser's time zone (exported for tests). */
export function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}
export function fromLocalInput(v: string): string | null {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

// ── programmes ──
export interface ProgrammeDraft {
  country: string; kind: string; title: Pair; body: Pair; eligibility: Pair; agency: string;
  commodityIds: string[]; regionIds: string[]; opensAt: string; closesAt: string; url: string; status: string;
  base: { title?: L; body?: L; eligibility?: L };
}
export type ProgrammeErrors = Partial<Record<"title" | "closesAt" | "url", string>>;

export function programmeDraft(row: Row | null, country: string): ProgrammeDraft {
  const m = (k: string) => field<L>(row, k) ?? {};
  return {
    country: field<string>(row, "countryIso2") ?? country, kind: field<string>(row, "kind") ?? "government_programme",
    title: pair(m("title")), body: pair(m("body")), eligibility: pair(m("eligibility")), agency: field<string>(row, "agency") ?? "",
    commodityIds: field<string[]>(row, "commodityIds") ?? [], regionIds: field<string[]>(row, "regionIds") ?? [],
    opensAt: (field<string>(row, "opensAt") ?? "").slice(0, 10), closesAt: (field<string>(row, "closesAt") ?? "").slice(0, 10),
    url: field<string>(row, "url") ?? "", status: field<string>(row, "status") ?? "draft",
    base: row ? { title: m("title"), body: m("body"), eligibility: m("eligibility") } : {},
  };
}
export function validateProgramme(d: ProgrammeDraft): ProgrammeErrors {
  const e: ProgrammeErrors = {};
  if (d.title.en.trim().length < 3) e.title = "pgTitleRequired";
  if (d.opensAt && d.closesAt && d.closesAt < d.opensAt) e.closesAt = "pgClosesBeforeOpens";
  if (d.url.trim() && !isUrl(d.url)) e.url = "pgUrlBad";
  return e;
}
export function programmeBody(d: ProgrammeDraft): Row {
  return {
    country_iso2: d.country, kind: d.kind, title: loc(d.base.title, d.title), body: loc(d.base.body, d.body), eligibility: loc(d.base.eligibility, d.eligibility),
    agency: d.agency.trim() || null, commodity_ids: d.commodityIds, region_ids: d.regionIds,
    opens_at: d.opensAt || null, closes_at: d.closesAt || null, url: d.url.trim() || null, status: d.status,
  };
}

// ── training items ──
export interface TrainingDraft {
  country: string; kind: string; title: Pair; body: Pair; commodityIds: string[]; startsAt: string; endsAt: string;
  venue: string; regionId: string; url: string; status: string; base: { title?: L; body?: L };
}
export type TrainingErrors = Partial<Record<"title" | "startsAt" | "endsAt" | "url", string>>;

export function trainingDraft(row: Row | null, country: string): TrainingDraft {
  const m = (k: string) => field<L>(row, k) ?? {};
  return {
    country: row ? (field<string | null>(row, "countryIso2") ?? "") : country, kind: field<string>(row, "kind") ?? "article",
    title: pair(m("title")), body: pair(m("body")), commodityIds: field<string[]>(row, "commodityIds") ?? [],
    startsAt: toLocalInput(field<string>(row, "startsAt")), endsAt: toLocalInput(field<string>(row, "endsAt")),
    venue: field<string>(row, "venue") ?? "", regionId: field<string>(row, "regionId") ?? "", url: field<string>(row, "url") ?? "",
    status: field<string>(row, "status") ?? "draft", base: row ? { title: m("title"), body: m("body") } : {},
  };
}
export function validateTraining(d: TrainingDraft): TrainingErrors {
  const e: TrainingErrors = {};
  if (d.title.en.trim().length < 3) e.title = "pgTitleRequired";
  if (d.kind === "event" && !d.startsAt) e.startsAt = "tiStartRequired";
  if (d.startsAt && d.endsAt && d.endsAt < d.startsAt) e.endsAt = "tiEndsBeforeStarts";
  if (d.url.trim() && !isUrl(d.url)) e.url = "pgUrlBad";
  return e;
}
export function trainingBody(d: TrainingDraft): Row {
  return {
    country_iso2: d.country || null, kind: d.kind, title: loc(d.base.title, d.title), body: loc(d.base.body, d.body), commodity_ids: d.commodityIds,
    starts_at: fromLocalInput(d.startsAt), ends_at: fromLocalInput(d.endsAt), venue: d.venue.trim() || null, region_id: d.regionId || null,
    url: d.url.trim() || null, status: d.status,
  };
}

// ── shared UI ──
const select = "h-10 w-full rounded-xl border border-border bg-background px-3 text-sm";
const area = "w-full rounded-xl border border-border bg-background p-3 text-sm";

function Shell({ title, intro, onClose, onJson, onSave, saving, children }: {
  title: string; intro: string; onClose: () => void; onJson: () => void; onSave: () => void; saving: boolean; children: ReactNode;
}) {
  const t = useTranslations("adm");
  return (
    <Dialog.Root open onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/40" />
        <Dialog.Content className="fixed start-1/2 top-1/2 z-50 flex max-h-[92vh] w-[min(52rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col rounded-2xl border border-border bg-card shadow-xl rtl:translate-x-1/2">
          <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
            <Dialog.Title className="text-lg font-semibold">{title}</Dialog.Title>
            <div className="flex items-center gap-1">
              <Button type="button" variant="ghost" size="sm" onClick={onJson}><Code2 aria-hidden className="size-4" />{t("frAsJson")}</Button>
              <Dialog.Close className="rounded-lg p-1.5 hover:bg-muted" aria-label={t("cancel")}><X className="size-4" /></Dialog.Close>
            </div>
          </div>
          <Dialog.Description className="px-5 pt-3 text-sm text-muted-fg">{intro}</Dialog.Description>
          <div className="space-y-6 overflow-y-auto px-5 py-4">{children}</div>
          <div className="flex justify-end gap-2 border-t border-border px-5 py-4">
            <Dialog.Close asChild><Button variant="ghost" size="sm">{t("cancel")}</Button></Dialog.Close>
            <Button size="sm" onClick={onSave} disabled={saving}>{t("save")}</Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** English (required where noted) and French side by side. */
function Bilingual({ id, label, value, onChange, rows, error, required }: {
  id: string; label: string; value: Pair; onChange: (p: Pair) => void; rows?: number; error?: string; required?: boolean;
}) {
  const t = useTranslations("adm");
  const Field = (lang: "en" | "fr") => {
    const props = { id: `${id}-${lang}`, value: value[lang], onChange: (e: { target: { value: string } }) => onChange({ ...value, [lang]: e.target.value }), "aria-invalid": lang === "en" && Boolean(error) };
    return rows ? <textarea {...props} rows={rows} className={area} /> : <Input {...props} />;
  };
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="space-y-1"><Label htmlFor={`${id}-en`}>{label} ({t("pdEnglish")}){required ? "" : ` ${t("pdOptional")}`}</Label>{Field("en")}{error ? <FieldError>{t(error)}</FieldError> : null}</div>
      <div className="space-y-1"><Label htmlFor={`${id}-fr`}>{label} ({t("pdFrench")}) {t("pdOptional")}</Label>{Field("fr")}</div>
    </div>
  );
}

function CheckList({ legend, hint, items, chosen, onChange }: { legend: string; hint: string; items: { id: string; name: string }[]; chosen: string[]; onChange: (ids: string[]) => void }) {
  return (
    <fieldset>
      <legend className="mb-1 text-sm font-semibold">{legend}</legend>
      <p className="mb-2 text-xs text-muted-fg">{hint}</p>
      <ul className="grid max-h-48 gap-x-4 gap-y-1.5 overflow-y-auto sm:grid-cols-3">
        {items.map((it) => (
          <li key={it.id}><label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="size-4 accent-[var(--brand)]" checked={chosen.includes(it.id)}
              onChange={(e) => onChange(e.target.checked ? [...chosen, it.id] : chosen.filter((x) => x !== it.id))} />{it.name}
          </label></li>
        ))}
      </ul>
    </fieldset>
  );
}

function useSave(table: AdminTable, row: Row | null, onClose: () => void) {
  const t = useTranslations("adm");
  const fb = useFeedback();
  const problem = useProblemMessage();
  const muts = useTableMutations(table);
  const save = (body: Row) => {
    const done = { onSuccess: () => { fb.success(body.status === "published" ? t("pgSavedLive") : t("pgSavedDraft")); onClose(); }, onError: (x: unknown) => fb.error(problem(x as never)) };
    if (row) muts.update.mutate({ id: String(field(row, "id")), body }, done); else muts.create.mutate(body, done);
  };
  return { save, saving: muts.create.isPending || muts.update.isPending, fb };
}

/** Admin → Catalogue → programmes: government programmes, grants, subsidies, loans and insurance farmers can apply for. */
export function ProgrammeForm({ row, onClose, onJson }: { row: Row | null; onClose: () => void; onJson: () => void }) {
  const t = useTranslations("adm");
  const locale = useLocale();
  const countries = useCountries();
  const [d, setD] = useState(() => programmeDraft(row, countries.data?.[0]?.iso2 ?? "GH"));
  const [errors, setErrors] = useState<ProgrammeErrors>({});
  const commodities = useCommodities(d.country);
  const regions = useRegions(d.country);
  const { save, saving, fb } = useSave("programmes", row, onClose);
  const set = <K extends keyof ProgrammeDraft>(k: K, v: ProgrammeDraft[K]) => setD((x) => ({ ...x, [k]: v }));
  const submit = () => {
    const e = validateProgramme(d);
    setErrors(e);
    if (Object.keys(e).length) { fb.error(t("frFix")); return; }
    save(programmeBody(d));
  };
  return (
    <Shell title={row ? t("pgEditTitle") : t("pgNewTitle")} intro={t("pgIntro")} onClose={onClose} onJson={onJson} onSave={submit} saving={saving}>
      <fieldset className="grid gap-4 sm:grid-cols-3">
        <legend className="sr-only">{t("pgBasics")}</legend>
        <div className="space-y-1"><Label htmlFor="pg-country">{t("country")}</Label>
          <select id="pg-country" className={select} value={d.country} onChange={(e) => setD((x) => ({ ...x, country: e.target.value, commodityIds: [], regionIds: [] }))}>
            {(countries.data ?? []).map((c) => <option key={c.iso2} value={c.iso2}>{pick(c.name, locale) || c.iso2}</option>)}
          </select></div>
        <div className="space-y-1"><Label htmlFor="pg-kind">{t("pdKind")}</Label>
          <select id="pg-kind" className={select} value={d.kind} onChange={(e) => set("kind", e.target.value)}>
            {PROGRAMME_KINDS.map((k) => <option key={k} value={k}>{t(`pgKind_${k}`)}</option>)}
          </select></div>
        <div className="space-y-1"><Label htmlFor="pg-status">{t("pgStatus")}</Label>
          <select id="pg-status" className={select} value={d.status} onChange={(e) => set("status", e.target.value)}>
            {STATUSES.map((s) => <option key={s} value={s}>{t(`pgStatus_${s}`)}</option>)}
          </select></div>
      </fieldset>
      <Bilingual id="pg-title" label={t("pgTitle")} value={d.title} onChange={(v) => set("title", v)} error={errors.title} required />
      <Bilingual id="pg-body" label={t("pgDescription")} value={d.body} onChange={(v) => set("body", v)} rows={4} />
      <Bilingual id="pg-elig" label={t("pgEligibility")} value={d.eligibility} onChange={(v) => set("eligibility", v)} rows={3} />
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1"><Label htmlFor="pg-agency">{t("pgAgency")}</Label>
          <Input id="pg-agency" value={d.agency} onChange={(e) => set("agency", e.target.value)} placeholder={t("pgAgencyExample")} /></div>
        <div className="space-y-1"><Label htmlFor="pg-url">{t("pgUrl")}</Label>
          <Input id="pg-url" type="url" inputMode="url" value={d.url} onChange={(e) => set("url", e.target.value)} placeholder="https://" aria-invalid={Boolean(errors.url)} />{errors.url ? <FieldError>{t(errors.url)}</FieldError> : null}</div>
        <div className="space-y-1"><Label htmlFor="pg-opens">{t("pgOpens")}</Label>
          <Input id="pg-opens" type="date" value={d.opensAt} onChange={(e) => set("opensAt", e.target.value)} /></div>
        <div className="space-y-1"><Label htmlFor="pg-closes">{t("pgCloses")}</Label>
          <Input id="pg-closes" type="date" value={d.closesAt} onChange={(e) => set("closesAt", e.target.value)} aria-invalid={Boolean(errors.closesAt)} />{errors.closesAt ? <FieldError>{t(errors.closesAt)}</FieldError> : null}</div>
      </div>
      <CheckList legend={t("pdCrops")} hint={t("pgCropsHint")} chosen={d.commodityIds} onChange={(ids) => set("commodityIds", ids)}
        items={(commodities.data?.data ?? []).map((c) => ({ id: c.id!, name: pick(c.name, locale) }))} />
      <CheckList legend={t("pgRegions")} hint={t("pgRegionsHint")} chosen={d.regionIds} onChange={(ids) => set("regionIds", ids)}
        items={(regions.data ?? []).map((r) => ({ id: r.id!, name: pick(r.name, locale) }))} />
    </Shell>
  );
}

/** Admin → Catalogue → training_items: articles, events, videos and courses for farmers. */
export function TrainingForm({ row, onClose, onJson }: { row: Row | null; onClose: () => void; onJson: () => void }) {
  const t = useTranslations("adm");
  const locale = useLocale();
  const countries = useCountries();
  const [d, setD] = useState(() => trainingDraft(row, countries.data?.[0]?.iso2 ?? "GH"));
  const [errors, setErrors] = useState<TrainingErrors>({});
  const commodities = useCommodities(d.country || "GH");
  const regions = useRegions(d.country || "GH");
  const { save, saving, fb } = useSave("training_items", row, onClose);
  const set = <K extends keyof TrainingDraft>(k: K, v: TrainingDraft[K]) => setD((x) => ({ ...x, [k]: v }));
  const submit = () => {
    const e = validateTraining(d);
    setErrors(e);
    if (Object.keys(e).length) { fb.error(t("frFix")); return; }
    save(trainingBody(d));
  };
  const timed = d.kind === "event" || d.kind === "course";
  return (
    <Shell title={row ? t("tiEditTitle") : t("tiNewTitle")} intro={t("tiIntro")} onClose={onClose} onJson={onJson} onSave={submit} saving={saving}>
      <fieldset className="grid gap-4 sm:grid-cols-3">
        <legend className="sr-only">{t("pgBasics")}</legend>
        <div className="space-y-1"><Label htmlFor="ti-country">{t("country")}</Label>
          <select id="ti-country" className={select} value={d.country} onChange={(e) => setD((x) => ({ ...x, country: e.target.value, commodityIds: [], regionId: "" }))}>
            <option value="">{t("pdAllCountries")}</option>
            {(countries.data ?? []).map((c) => <option key={c.iso2} value={c.iso2}>{pick(c.name, locale) || c.iso2}</option>)}
          </select></div>
        <div className="space-y-1"><Label htmlFor="ti-kind">{t("pdKind")}</Label>
          <select id="ti-kind" className={select} value={d.kind} onChange={(e) => set("kind", e.target.value)}>
            {TRAINING_KINDS.map((k) => <option key={k} value={k}>{t(`tiKind_${k}`)}</option>)}
          </select></div>
        <div className="space-y-1"><Label htmlFor="ti-status">{t("pgStatus")}</Label>
          <select id="ti-status" className={select} value={d.status} onChange={(e) => set("status", e.target.value)}>
            {STATUSES.map((s) => <option key={s} value={s}>{t(`pgStatus_${s}`)}</option>)}
          </select></div>
      </fieldset>
      <Bilingual id="ti-title" label={t("pgTitle")} value={d.title} onChange={(v) => set("title", v)} error={errors.title} required />
      <Bilingual id="ti-body" label={t("pgDescription")} value={d.body} onChange={(v) => set("body", v)} rows={5} />
      {timed ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1"><Label htmlFor="ti-starts">{t("tiStarts")}{d.kind === "event" ? "" : ` ${t("pdOptional")}`}</Label>
            <Input id="ti-starts" type="datetime-local" value={d.startsAt} onChange={(e) => set("startsAt", e.target.value)} aria-invalid={Boolean(errors.startsAt)} />{errors.startsAt ? <FieldError>{t(errors.startsAt)}</FieldError> : null}</div>
          <div className="space-y-1"><Label htmlFor="ti-ends">{t("tiEnds")} {t("pdOptional")}</Label>
            <Input id="ti-ends" type="datetime-local" value={d.endsAt} onChange={(e) => set("endsAt", e.target.value)} aria-invalid={Boolean(errors.endsAt)} />{errors.endsAt ? <FieldError>{t(errors.endsAt)}</FieldError> : null}</div>
          <div className="space-y-1"><Label htmlFor="ti-venue">{t("tiVenue")} {t("pdOptional")}</Label>
            <Input id="ti-venue" value={d.venue} onChange={(e) => set("venue", e.target.value)} placeholder={t("tiVenueExample")} /></div>
          <div className="space-y-1"><Label htmlFor="ti-region">{t("tiRegion")}</Label>
            <select id="ti-region" className={select} value={d.regionId} onChange={(e) => set("regionId", e.target.value)}>
              <option value="">{t("frNational")}</option>
              {(regions.data ?? []).map((r) => <option key={r.id} value={r.id}>{pick(r.name, locale)}</option>)}
            </select></div>
        </div>
      ) : null}
      <div className="space-y-1"><Label htmlFor="ti-url">{d.kind === "video" ? t("tiVideoUrl") : t("pgUrl")}</Label>
        <Input id="ti-url" type="url" inputMode="url" value={d.url} onChange={(e) => set("url", e.target.value)} placeholder="https://" aria-invalid={Boolean(errors.url)} />{errors.url ? <FieldError>{t(errors.url)}</FieldError> : null}</div>
      <CheckList legend={t("pdCrops")} hint={t("pgCropsHint")} chosen={d.commodityIds} onChange={(ids) => set("commodityIds", ids)}
        items={(commodities.data?.data ?? []).map((c) => ({ id: c.id!, name: pick(c.name, locale) }))} />
    </Shell>
  );
}
