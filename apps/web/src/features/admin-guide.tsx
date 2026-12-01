"use client";
import { ArrowDown, ArrowUp, Code2, Eye, EyeOff, Plus, Trash2, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Dialog } from "radix-ui";
import { useState } from "react";
import { Markdown } from "@/components/content/markdown";
import { useFeedback, useProblemMessage } from "@/components/feedback/feedback";
import { Button, FieldError, Input, Label } from "@/components/ui/primitives";
import { field, useCountries, useTableMutations, type Row } from "@/lib/api/admin";
import { useCommodities } from "@/lib/api/queries";
import { pick } from "@/lib/utils";

/** Standard sections of a crop guide, in growing-season order; "custom" lets the writer name their own. */
export const SECTION_PRESETS = ["land_preparation", "varieties", "planting", "fertiliser", "weeding", "pests_diseases", "harvesting", "storage", "selling"] as const;

type L = Record<string, string>;
export interface SectionDraft { key: string; titleEn: string; titleFr: string; bodyEn: string; bodyFr: string; title?: L; body?: L }
export interface GuideDraft {
  country: string; commodityId: string; titleEn: string; titleFr: string; summaryEn: string; summaryFr: string;
  sections: SectionDraft[]; base: { title?: L; summary?: L };
}
export type GuideErrors = Partial<Record<"commodityId" | "titleEn" | "sections", string>> & { secs?: Record<number, Partial<Record<"titleEn" | "bodyEn", string>>> };

const loc = (base: L | undefined, en: string, fr: string): L => {
  const out: L = { ...(base ?? {}) };
  if (en.trim()) out.en = en.trim(); else delete out.en;
  if (fr.trim()) out.fr = fr.trim(); else delete out.fr;
  return out;
};

/** A stable, unique key for each section (used for the guide's table of contents links). */
export function sectionKeys(sections: { key: string; titleEn: string }[]): string[] {
  const seen = new Map<string, number>();
  return sections.map((s) => {
    const raw = (s.key && s.key !== "custom" ? s.key : s.titleEn).toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40) || "section";
    const n = (seen.get(raw) ?? 0) + 1;
    seen.set(raw, n);
    return n === 1 ? raw : `${raw}_${n}`;
  });
}

export function validateGuide(d: GuideDraft): GuideErrors {
  const e: GuideErrors = {};
  if (!d.commodityId) e.commodityId = "frCropRequired";
  if (d.titleEn.trim().length < 3) e.titleEn = "cgTitleRequired";
  if (!d.sections.length) e.sections = "cgSectionRequired";
  d.sections.forEach((s, i) => {
    const se: NonNullable<GuideErrors["secs"]>[number] = {};
    if (!s.titleEn.trim()) se.titleEn = "cgSectionTitleRequired";
    if (s.bodyEn.trim().length < 20) se.bodyEn = "cgSectionBodyRequired";
    if (Object.keys(se).length) (e.secs ??= {})[i] = se;
  });
  return e;
}

export function guideBody(d: GuideDraft): Row {
  const keys = sectionKeys(d.sections);
  return {
    country_iso2: d.country, commodity_id: d.commodityId,
    title: loc(d.base.title, d.titleEn, d.titleFr), summary: loc(d.base.summary, d.summaryEn, d.summaryFr),
    sections: d.sections.map((s, i) => ({ key: keys[i], title: loc(s.title, s.titleEn, s.titleFr), body: loc(s.body, s.bodyEn, s.bodyFr) })),
  };
}

export function guideDraftFromRow(row: Row | null, country: string): GuideDraft {
  const m = (k: string) => (field<L>(row, k) ?? {}) as L;
  const secs = field<{ key: string; title?: L; body?: L }[]>(row, "sections") ?? [];
  return {
    country: field<string>(row, "countryIso2") ?? country, commodityId: field<string>(row, "commodityId") ?? "",
    titleEn: m("title").en ?? "", titleFr: m("title").fr ?? "", summaryEn: m("summary").en ?? "", summaryFr: m("summary").fr ?? "",
    sections: secs.map((s) => ({ key: s.key, title: s.title, body: s.body, titleEn: s.title?.en ?? "", titleFr: s.title?.fr ?? "", bodyEn: s.body?.en ?? "", bodyFr: s.body?.fr ?? "" })),
    base: row ? { title: m("title"), summary: m("summary") } : {},
  };
}

const select = "h-10 w-full rounded-xl border border-border bg-background px-3 text-sm";
const area = "w-full rounded-xl border border-border bg-background p-3 font-mono text-sm leading-relaxed";

/**
 * Admin → Catalogue → crop_guides: a form instead of raw JSON. One guide per crop and country, written as sections
 * (Markdown) with a preview. Saves as a draft; an agronomist signs it off with the tick before farmers see it.
 */
export function CropGuideForm({ row, onClose, onJson }: { row: Row | null; onClose: () => void; onJson: () => void }) {
  const t = useTranslations("adm");
  const locale = useLocale();
  const fb = useFeedback();
  const problem = useProblemMessage();
  const countries = useCountries();
  const [d, setD] = useState<GuideDraft>(() => {
    const draft = guideDraftFromRow(row, countries.data?.[0]?.iso2 ?? "GH");
    // A new guide starts with the first few standard sections, ready to fill in.
    return row ? draft : { ...draft, sections: (["land_preparation", "planting", "harvesting"] as const).map((k) => ({ key: k, titleEn: t(`cgSec_${k}`), titleFr: "", bodyEn: "", bodyFr: "" })) };
  });
  const [errors, setErrors] = useState<GuideErrors>({});
  const [preview, setPreview] = useState<Record<number, boolean>>({});
  const [adding, setAdding] = useState<string>("varieties");
  const commodities = useCommodities(d.country);
  const muts = useTableMutations("crop_guides");
  const err = (k: string | undefined) => (k ? <FieldError>{t(k)}</FieldError> : null);
  const setSec = (i: number, patch: Partial<SectionDraft>) => setD((x) => ({ ...x, sections: x.sections.map((s, j) => (j === i ? { ...s, ...patch } : s)) }));
  const move = (i: number, by: number) => setD((x) => {
    const s = [...x.sections]; const j = i + by;
    if (j < 0 || j >= s.length) return x;
    [s[i], s[j]] = [s[j]!, s[i]!];
    return { ...x, sections: s };
  });
  const used = new Set(d.sections.map((s) => s.key));
  const addSection = () => setD((x) => ({ ...x, sections: [...x.sections, { key: adding, titleEn: adding === "custom" ? "" : t(`cgSec_${adding}`), titleFr: "", bodyEn: "", bodyFr: "" }] }));

  const save = () => {
    const e = validateGuide(d);
    setErrors(e);
    if (Object.keys(e).length) { fb.error(t("frFix")); return; }
    const done = { onSuccess: () => { fb.success(t("cgSaved")); onClose(); }, onError: (x: unknown) => fb.error(problem(x as never)) };
    if (row) muts.update.mutate({ id: String(field(row, "id")), body: guideBody(d) }, done); else muts.create.mutate(guideBody(d), done);
  };

  return (
    <Dialog.Root open onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/40" />
        <Dialog.Content className="fixed start-1/2 top-1/2 z-50 flex max-h-[92vh] w-[min(56rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col rounded-2xl border border-border bg-card shadow-xl rtl:translate-x-1/2">
          <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
            <Dialog.Title className="text-lg font-semibold">{row ? t("cgEditTitle") : t("cgNewTitle")}</Dialog.Title>
            <div className="flex items-center gap-1">
              <Button type="button" variant="ghost" size="sm" onClick={onJson}><Code2 aria-hidden className="size-4" />{t("frAsJson")}</Button>
              <Dialog.Close className="rounded-lg p-1.5 hover:bg-muted" aria-label={t("cancel")}><X className="size-4" /></Dialog.Close>
            </div>
          </div>
          <Dialog.Description className="px-5 pt-3 text-sm text-muted-fg">{t("cgIntro")}</Dialog.Description>

          <div className="space-y-6 overflow-y-auto px-5 py-4">
            <fieldset className="grid gap-4 sm:grid-cols-2">
              <legend className="mb-2 text-sm font-semibold">{t("cgAbout")}</legend>
              <div className="space-y-1"><Label htmlFor="cg-country">{t("country")}</Label>
                <select id="cg-country" className={select} value={d.country} onChange={(e) => setD((x) => ({ ...x, country: e.target.value, commodityId: "" }))}>
                  {(countries.data ?? []).map((c) => <option key={c.iso2} value={c.iso2}>{pick(c.name, locale) || c.iso2}</option>)}
                </select></div>
              <div className="space-y-1"><Label htmlFor="cg-crop">{t("cgCrop")}</Label>
                <select id="cg-crop" className={select} value={d.commodityId} onChange={(e) => setD((x) => ({ ...x, commodityId: e.target.value }))} aria-invalid={Boolean(errors.commodityId)}>
                  <option value="">{t("frChooseCrop")}</option>
                  {(commodities.data?.data ?? []).map((c) => <option key={c.id} value={c.id}>{pick(c.name, locale)}</option>)}
                </select>{err(errors.commodityId)}</div>
              <div className="space-y-1"><Label htmlFor="cg-title">{t("cgTitleEn")}</Label>
                <Input id="cg-title" value={d.titleEn} onChange={(e) => setD((x) => ({ ...x, titleEn: e.target.value }))} placeholder={t("cgTitleExample")} aria-invalid={Boolean(errors.titleEn)} />{err(errors.titleEn)}</div>
              <div className="space-y-1"><Label htmlFor="cg-title-fr">{t("cgTitleFr")}</Label>
                <Input id="cg-title-fr" value={d.titleFr} onChange={(e) => setD((x) => ({ ...x, titleFr: e.target.value }))} /></div>
              <div className="space-y-1"><Label htmlFor="cg-summary">{t("cgSummaryEn")}</Label>
                <textarea id="cg-summary" rows={2} className={area} value={d.summaryEn} onChange={(e) => setD((x) => ({ ...x, summaryEn: e.target.value }))} /></div>
              <div className="space-y-1"><Label htmlFor="cg-summary-fr">{t("cgSummaryFr")}</Label>
                <textarea id="cg-summary-fr" rows={2} className={area} value={d.summaryFr} onChange={(e) => setD((x) => ({ ...x, summaryFr: e.target.value }))} /></div>
            </fieldset>

            <fieldset className="space-y-3">
              <legend className="mb-1 text-sm font-semibold">{t("cgSections")}</legend>
              <p className="text-xs text-muted-fg">{t("cgMarkdownHint")}</p>
              {err(errors.sections)}
              <ol className="space-y-3">
                {d.sections.map((s, i) => {
                  const se = errors.secs?.[i] ?? {};
                  const showing = preview[i];
                  return (
                    <li key={i} className="space-y-3 rounded-xl border border-border p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-sm font-semibold">{t("cgSectionN", { n: i + 1 })}{s.titleEn ? `: ${s.titleEn}` : ""}</p>
                        <div className="flex items-center gap-1">
                          <button type="button" onClick={() => setPreview((p) => ({ ...p, [i]: !p[i] }))} aria-pressed={Boolean(showing)} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium hover:bg-muted">
                            {showing ? <EyeOff aria-hidden className="size-3.5" /> : <Eye aria-hidden className="size-3.5" />}{showing ? t("cgEdit") : t("cgPreview")}
                          </button>
                          <button type="button" onClick={() => move(i, -1)} disabled={i === 0} aria-label={t("cgMoveUp", { n: i + 1 })} className="rounded-lg p-1.5 hover:bg-muted disabled:opacity-40"><ArrowUp aria-hidden className="size-4" /></button>
                          <button type="button" onClick={() => move(i, 1)} disabled={i === d.sections.length - 1} aria-label={t("cgMoveDown", { n: i + 1 })} className="rounded-lg p-1.5 hover:bg-muted disabled:opacity-40"><ArrowDown aria-hidden className="size-4" /></button>
                          <button type="button" onClick={() => setD((x) => ({ ...x, sections: x.sections.filter((_, j) => j !== i) }))} aria-label={t("cgRemoveSection", { n: i + 1 })} className="rounded-lg p-1.5 text-down hover:bg-down/10"><Trash2 aria-hidden className="size-4" /></button>
                        </div>
                      </div>
                      {showing ? (
                        <div className="rounded-lg border border-dashed border-border p-4">
                          <h3 className="text-lg font-semibold">{s.titleEn}</h3>
                          <Markdown source={s.bodyEn} className="prose-sm" />
                        </div>
                      ) : (
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div className="space-y-1"><Label htmlFor={`cg-st-${i}`}>{t("cgSectionTitleEn")}</Label>
                            <Input id={`cg-st-${i}`} value={s.titleEn} onChange={(e) => setSec(i, { titleEn: e.target.value })} aria-invalid={Boolean(se.titleEn)} />{err(se.titleEn)}</div>
                          <div className="space-y-1"><Label htmlFor={`cg-st-fr-${i}`}>{t("cgSectionTitleFr")}</Label>
                            <Input id={`cg-st-fr-${i}`} value={s.titleFr} onChange={(e) => setSec(i, { titleFr: e.target.value })} /></div>
                          <div className="space-y-1"><Label htmlFor={`cg-sb-${i}`}>{t("cgSectionBodyEn")}</Label>
                            <textarea id={`cg-sb-${i}`} rows={7} className={area} value={s.bodyEn} onChange={(e) => setSec(i, { bodyEn: e.target.value })} aria-invalid={Boolean(se.bodyEn)} />{err(se.bodyEn)}</div>
                          <div className="space-y-1"><Label htmlFor={`cg-sb-fr-${i}`}>{t("cgSectionBodyFr")}</Label>
                            <textarea id={`cg-sb-fr-${i}`} rows={7} className={area} value={s.bodyFr} onChange={(e) => setSec(i, { bodyFr: e.target.value })} /></div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ol>
              <div className="flex flex-wrap items-end gap-2">
                <div className="space-y-1"><Label htmlFor="cg-add">{t("cgAddWhich")}</Label>
                  <select id="cg-add" className={select} value={adding} onChange={(e) => setAdding(e.target.value)}>
                    {SECTION_PRESETS.map((k) => <option key={k} value={k}>{t(`cgSec_${k}`)}{used.has(k) ? ` ${t("cgAlreadyAdded")}` : ""}</option>)}
                    <option value="custom">{t("cgSec_custom")}</option>
                  </select></div>
                <Button type="button" variant="outline" onClick={addSection}><Plus aria-hidden className="size-4" />{t("cgAddSection")}</Button>
              </div>
            </fieldset>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-5 py-4">
            <p className="text-xs text-muted-fg">{t("frDraftNote")}</p>
            <div className="flex gap-2">
              <Dialog.Close asChild><Button variant="ghost" size="sm">{t("cancel")}</Button></Dialog.Close>
              <Button size="sm" onClick={save} disabled={muts.create.isPending || muts.update.isPending}>{t("save")}</Button>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
