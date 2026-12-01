"use client";
import { Code2, Plus, Trash2, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Dialog } from "radix-ui";
import { useState } from "react";
import { useFeedback, useProblemMessage } from "@/components/feedback/feedback";
import { Button, FieldError, Input, Label } from "@/components/ui/primitives";
import { field, useAdminTable, useCountries, useTableMutations, type Row } from "@/lib/api/admin";
import { useCommodities, useRegions } from "@/lib/api/queries";
import { pick } from "@/lib/utils";

export const STAGES = ["basal", "top_dress", "side_dress", "foliar"] as const;
const FARMING = ["subsistence", "commercial", "mixed", "organic", "irrigated", "rainfed"] as const;
const MAX_RATE = 2000; // kg/ha: far above any real recommendation, catches typos like an extra zero

type L = Record<string, string>;
export interface AppDraft { stage: string; productCode: string; rate: string; timingEn: string; timingFr: string; methodEn: string; methodFr: string; timing?: L; method?: L }
export interface RuleDraft {
  country: string; commodityId: string; regionId: string; farmingType: string;
  applications: AppDraft[]; notesEn: string; notesFr: string; source: string; notes?: L;
}
export type RuleErrors = Partial<Record<"commodityId" | "source" | "applications", string>> & { apps?: Record<number, Partial<Record<"productCode" | "rate" | "timingEn", string>>> };

const blankApp = (): AppDraft => ({ stage: "basal", productCode: "", rate: "", timingEn: "", timingFr: "", methodEn: "", methodFr: "" });

/** Checks a plan before saving (exported for tests). Returns message keys from the "adm" namespace. */
export function validateRule(d: RuleDraft): RuleErrors {
  const e: RuleErrors = {};
  if (!d.commodityId) e.commodityId = "frCropRequired";
  if (d.source.trim().length < 5) e.source = "frSourceRequired";
  if (!d.applications.length) e.applications = "frAppRequired";
  d.applications.forEach((a, i) => {
    const r = Number(a.rate);
    const ae: NonNullable<RuleErrors["apps"]>[number] = {};
    if (!a.productCode) ae.productCode = "frProductRequired";
    if (!a.rate.trim() || !Number.isFinite(r) || r <= 0 || r > MAX_RATE) ae.rate = "frRateBad";
    if (!a.timingEn.trim()) ae.timingEn = "frTimingRequired";
    if (Object.keys(ae).length) (e.apps ??= {})[i] = ae;
  });
  return e;
}

/** Localised text, keeping any languages the form doesn't show (e.g. Twi added elsewhere). */
const loc = (base: L | undefined, en: string, fr: string): L => {
  const out: L = { ...(base ?? {}), en: en.trim() };
  if (fr.trim()) out.fr = fr.trim(); else delete out.fr;
  return out;
};

/** The row the API stores (column names), from the form (exported for tests). */
export function ruleBody(d: RuleDraft): Row {
  return {
    country_iso2: d.country, commodity_id: d.commodityId, region_id: d.regionId || null, farming_type: d.farmingType || null,
    applications: d.applications.map((a) => {
      const method = loc(a.method, a.methodEn, a.methodFr);
      return { stage: a.stage, productCode: a.productCode, rateKgPerHa: Number(a.rate), timing: loc(a.timing, a.timingEn, a.timingFr), ...(method.en ? { method } : {}) };
    }),
    notes: d.notesEn.trim() || d.notesFr.trim() ? loc(d.notes, d.notesEn, d.notesFr) : (d.notes ?? {}),
    source: d.source.trim(),
  };
}

/** A stored row back into the form (exported for tests). */
export function draftFromRow(row: Row | null, country: string): RuleDraft {
  if (!row) return { country, commodityId: "", regionId: "", farmingType: "", applications: [blankApp()], notesEn: "", notesFr: "", source: "" };
  const apps = (field<{ stage: string; productCode: string; rateKgPerHa: number; timing?: L; method?: L }[]>(row, "applications") ?? []);
  const notes = field<L>(row, "notes") ?? {};
  return {
    country: field<string>(row, "countryIso2") ?? country, commodityId: field<string>(row, "commodityId") ?? "",
    regionId: field<string>(row, "regionId") ?? "", farmingType: field<string>(row, "farmingType") ?? "",
    applications: apps.length ? apps.map((a) => ({
      stage: a.stage, productCode: a.productCode, rate: String(a.rateKgPerHa ?? ""), timing: a.timing, method: a.method,
      timingEn: a.timing?.en ?? "", timingFr: a.timing?.fr ?? "", methodEn: a.method?.en ?? "", methodFr: a.method?.fr ?? "",
    })) : [blankApp()],
    notes, notesEn: notes.en ?? "", notesFr: notes.fr ?? "", source: field<string>(row, "source") ?? "",
  };
}

const select = "h-10 w-full rounded-xl border border-border bg-background px-3 text-sm";

/**
 * Admin → Catalogue → fertiliser_rules: a form instead of raw JSON. Saving keeps the plan as a draft; an agronomist
 * (or admin) signs it off with the tick in the table before the farmers' calculator uses it.
 */
export function FertiliserRuleForm({ row, onClose, onJson }: { row: Row | null; onClose: () => void; onJson: () => void }) {
  const t = useTranslations("adm");
  const tt = useTranslations("tools");
  const locale = useLocale();
  const fb = useFeedback();
  const problem = useProblemMessage();
  const countries = useCountries();
  const [d, setD] = useState<RuleDraft>(() => draftFromRow(row, countries.data?.[0]?.iso2 ?? "GH"));
  const [errors, setErrors] = useState<RuleErrors>({});
  const commodities = useCommodities(d.country);
  const regions = useRegions(d.country);
  const products = (useAdminTable("fertiliser_products", "").data?.pages.flatMap((p) => p.data) ?? []) as Row[];
  const countryProducts = products.filter((p) => !field(p, "countryIso2") || field(p, "countryIso2") === d.country);
  const muts = useTableMutations("fertiliser_rules");
  const set = <K extends keyof RuleDraft>(k: K, v: RuleDraft[K]) => setD((x) => ({ ...x, [k]: v }));
  const setApp = (i: number, patch: Partial<AppDraft>) => setD((x) => ({ ...x, applications: x.applications.map((a, j) => (j === i ? { ...a, ...patch } : a)) }));
  const err = (k: string | undefined) => (k ? <FieldError>{t(k)}</FieldError> : null);

  const save = () => {
    const e = validateRule(d);
    setErrors(e);
    if (Object.keys(e).length) { fb.error(t("frFix")); return; }
    const done = { onSuccess: () => { fb.success(t("frSaved")); onClose(); }, onError: (x: unknown) => fb.error(problem(x as never)) };
    if (row) muts.update.mutate({ id: String(field(row, "id")), body: ruleBody(d) }, done); else muts.create.mutate(ruleBody(d), done);
  };

  return (
    <Dialog.Root open onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/40" />
        <Dialog.Content className="fixed start-1/2 top-1/2 z-50 flex max-h-[92vh] w-[min(52rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col rounded-2xl border border-border bg-card shadow-xl rtl:translate-x-1/2">
          <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
            <Dialog.Title className="text-lg font-semibold">{row ? t("frEditTitle") : t("frNewTitle")}</Dialog.Title>
            <div className="flex items-center gap-1">
              <Button type="button" variant="ghost" size="sm" onClick={onJson}><Code2 aria-hidden className="size-4" />{t("frAsJson")}</Button>
              <Dialog.Close className="rounded-lg p-1.5 hover:bg-muted" aria-label={t("cancel")}><X className="size-4" /></Dialog.Close>
            </div>
          </div>
          <Dialog.Description className="px-5 pt-3 text-sm text-muted-fg">{t("frIntro")}</Dialog.Description>

          <div className="space-y-6 overflow-y-auto px-5 py-4">
            <fieldset className="grid gap-4 sm:grid-cols-2">
              <legend className="mb-2 text-sm font-semibold">{t("frWhich")}</legend>
              <div className="space-y-1"><Label htmlFor="fr-country">{t("country")}</Label>
                <select id="fr-country" className={select} value={d.country} onChange={(e) => setD((x) => ({ ...x, country: e.target.value, commodityId: "", regionId: "" }))}>
                  {(countries.data ?? []).map((c) => <option key={c.iso2} value={c.iso2}>{pick(c.name, locale) || c.iso2}</option>)}
                </select></div>
              <div className="space-y-1"><Label htmlFor="fr-crop">{tt("crop")}</Label>
                <select id="fr-crop" className={select} value={d.commodityId} onChange={(e) => set("commodityId", e.target.value)} aria-invalid={Boolean(errors.commodityId)}>
                  <option value="">{t("frChooseCrop")}</option>
                  {(commodities.data?.data ?? []).map((c) => <option key={c.id} value={c.id}>{pick(c.name, locale)}</option>)}
                </select>{err(errors.commodityId)}</div>
              <div className="space-y-1"><Label htmlFor="fr-region">{tt("region")}</Label>
                <select id="fr-region" className={select} value={d.regionId} onChange={(e) => set("regionId", e.target.value)}>
                  <option value="">{t("frNational")}</option>
                  {(regions.data ?? []).map((r) => <option key={r.id} value={r.id}>{pick(r.name, locale)}</option>)}
                </select></div>
              <div className="space-y-1"><Label htmlFor="fr-type">{tt("farmingType")}</Label>
                <select id="fr-type" className={select} value={d.farmingType} onChange={(e) => set("farmingType", e.target.value)}>
                  <option value="">{t("frAnyFarming")}</option>
                  {FARMING.map((x) => <option key={x} value={x}>{tt(`ft_${x}`)}</option>)}
                </select></div>
            </fieldset>

            <fieldset className="space-y-3">
              <legend className="mb-1 text-sm font-semibold">{t("frApplications")}</legend>
              {err(errors.applications)}
              <ol className="space-y-3">
                {d.applications.map((a, i) => {
                  const ae = errors.apps?.[i] ?? {};
                  return (
                    <li key={i} className="space-y-3 rounded-xl border border-border p-4">
                      <div className="flex items-center justify-between">
                        <p className="text-sm font-semibold">{t("frApplicationN", { n: i + 1 })}</p>
                        {d.applications.length > 1 ? (
                          <button type="button" onClick={() => setD((x) => ({ ...x, applications: x.applications.filter((_, j) => j !== i) }))}
                            className="rounded-lg p-1.5 text-down hover:bg-down/10" aria-label={t("frRemoveApp", { n: i + 1 })}><Trash2 aria-hidden className="size-4" /></button>
                        ) : null}
                      </div>
                      <div className="grid gap-3 sm:grid-cols-3">
                        <div className="space-y-1"><Label htmlFor={`fr-stage-${i}`}>{tt("stage")}</Label>
                          <select id={`fr-stage-${i}`} className={select} value={a.stage} onChange={(e) => setApp(i, { stage: e.target.value })}>
                            {STAGES.map((s) => <option key={s} value={s}>{tt(`stage_${s}`)}</option>)}
                          </select></div>
                        <div className="space-y-1"><Label htmlFor={`fr-product-${i}`}>{tt("product")}</Label>
                          <select id={`fr-product-${i}`} className={select} value={a.productCode} onChange={(e) => setApp(i, { productCode: e.target.value })} aria-invalid={Boolean(ae.productCode)}>
                            <option value="">{t("frChooseProduct")}</option>
                            {countryProducts.map((p) => <option key={String(field(p, "code"))} value={String(field(p, "code"))}>{pick(field(p, "name") as L, locale) || String(field(p, "code"))}</option>)}
                          </select>{err(ae.productCode)}</div>
                        <div className="space-y-1"><Label htmlFor={`fr-rate-${i}`}>{t("frRate")}</Label>
                          <Input id={`fr-rate-${i}`} inputMode="decimal" value={a.rate} onChange={(e) => setApp(i, { rate: e.target.value })} aria-invalid={Boolean(ae.rate)} />{err(ae.rate)}</div>
                      </div>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div className="space-y-1"><Label htmlFor={`fr-time-${i}`}>{t("frTimingEn")}</Label>
                          <Input id={`fr-time-${i}`} value={a.timingEn} onChange={(e) => setApp(i, { timingEn: e.target.value })} placeholder={t("frTimingExample")} aria-invalid={Boolean(ae.timingEn)} />{err(ae.timingEn)}</div>
                        <div className="space-y-1"><Label htmlFor={`fr-method-${i}`}>{t("frMethodEn")}</Label>
                          <Input id={`fr-method-${i}`} value={a.methodEn} onChange={(e) => setApp(i, { methodEn: e.target.value })} placeholder={t("frMethodExample")} /></div>
                        <div className="space-y-1"><Label htmlFor={`fr-time-fr-${i}`}>{t("frTimingFr")}</Label>
                          <Input id={`fr-time-fr-${i}`} value={a.timingFr} onChange={(e) => setApp(i, { timingFr: e.target.value })} /></div>
                        <div className="space-y-1"><Label htmlFor={`fr-method-fr-${i}`}>{t("frMethodFr")}</Label>
                          <Input id={`fr-method-fr-${i}`} value={a.methodFr} onChange={(e) => setApp(i, { methodFr: e.target.value })} /></div>
                      </div>
                    </li>
                  );
                })}
              </ol>
              <Button type="button" variant="outline" size="sm" onClick={() => setD((x) => ({ ...x, applications: [...x.applications, { ...blankApp(), stage: "top_dress" }] }))}>
                <Plus aria-hidden className="size-4" />{t("frAddApp")}
              </Button>
            </fieldset>

            <fieldset className="grid gap-4 sm:grid-cols-2">
              <legend className="mb-2 text-sm font-semibold">{t("frSourceAndNotes")}</legend>
              <div className="space-y-1 sm:col-span-2"><Label htmlFor="fr-source">{t("frSource")}</Label>
                <Input id="fr-source" value={d.source} onChange={(e) => set("source", e.target.value)} placeholder={t("frSourceExample")} aria-invalid={Boolean(errors.source)} />{err(errors.source)}</div>
              <div className="space-y-1"><Label htmlFor="fr-notes">{t("frNotesEn")}</Label>
                <textarea id="fr-notes" rows={3} value={d.notesEn} onChange={(e) => set("notesEn", e.target.value)} className="w-full rounded-xl border border-border bg-background p-3 text-sm" /></div>
              <div className="space-y-1"><Label htmlFor="fr-notes-fr">{t("frNotesFr")}</Label>
                <textarea id="fr-notes-fr" rows={3} value={d.notesFr} onChange={(e) => set("notesFr", e.target.value)} className="w-full rounded-xl border border-border bg-background p-3 text-sm" /></div>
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
