"use client";
import { Code2, Plus, Trash2, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Dialog } from "radix-ui";
import { useState } from "react";
import { useFeedback, useProblemMessage } from "@/components/feedback/feedback";
import { Button, FieldError, Input, Label } from "@/components/ui/primitives";
import { field, useCountries, useTableMutations, type Row } from "@/lib/api/admin";
import { useCommodities } from "@/lib/api/queries";
import { pick } from "@/lib/utils";

/** The weather measures the API computes for the coming week (insights.logic weatherMetrics). */
export const METRICS = ["precip_max_3d", "precip_sum_7d", "dry_days_ahead", "temp_max", "temp_mean", "humidity_mean", "warm_humid_days", "wind_max"] as const;
export const OPS = [">=", "<=", ">", "<", "=="] as const;
const SEVERITIES = ["info", "warning", "critical"] as const;

type L = Record<string, string>;
type Cmp = { metric: string; op: string; value: number };
type Condition = { all?: (Cmp | Condition)[]; any?: (Cmp | Condition)[] } | Cmp;
export interface CondRow { metric: string; op: string; value: string }
export interface AdviceDraft {
  country: string; commodityId: string; code: string; severity: string; active: boolean; months: number[];
  mode: "all" | "any"; rows: CondRow[]; complex: boolean; messageEn: string; messageFr: string; others: L; i18nKey: string | null; base: { message?: L };
}
export type AdviceErrors = Partial<Record<"code" | "rows" | "messageEn", string>>;

/**
 * The stored condition as rows for the form (exported for tests). A single comparison, or one flat "all"/"any" list,
 * fits; anything nested returns null and is kept exactly as it is (edit it as JSON).
 */
export function conditionRows(c: Condition | null | undefined): { mode: "all" | "any"; rows: CondRow[] } | null {
  if (!c) return { mode: "all", rows: [] };
  const toRow = (x: Cmp | Condition): CondRow | null => ("metric" in x && typeof x.metric === "string" ? { metric: x.metric, op: x.op, value: String(x.value) } : null);
  if ("metric" in c) { const r = toRow(c); return r ? { mode: "all", rows: [r] } : null; }
  const mode = c.all ? "all" : c.any ? "any" : null;
  const list = c.all ?? c.any;
  if (!mode || !list) return null;
  const rows = list.map(toRow);
  return rows.every(Boolean) ? { mode, rows: rows as CondRow[] } : null;
}

export function conditionFromRows(mode: "all" | "any", rows: CondRow[]): Condition {
  const cmps = rows.map((r) => ({ metric: r.metric, op: r.op as Cmp["op"], value: Number(r.value) }));
  return cmps.length === 1 ? cmps[0]! : { [mode]: cmps };
}

/** The other languages a rule can be translated into: the country's languages (or every country's, for an all-country rule), plus any already written. */
export function translationLangs(countries: { iso2: string; locales?: string[] }[], country: string, others: L): string[] {
  const from = countries.filter((c) => !country || c.iso2 === country).flatMap((c) => c.locales ?? []);
  const langs = [...from, ...Object.keys(others)].map((l) => l.split("-")[0]!.toLowerCase()).filter((l) => l !== "en" && l !== "fr");
  return [...new Set(langs)].sort();
}

export function adviceDraft(row: Row | null, country: string): AdviceDraft {
  const message = field<L>(row, "message") ?? {};
  const parsed = conditionRows(field<Condition>(row, "condition"));
  return {
    country: row ? (field<string | null>(row, "countryIso2") ?? "") : country, commodityId: field<string>(row, "commodityId") ?? "",
    code: field<string>(row, "code") ?? "", severity: field<string>(row, "severity") ?? "warning", active: row ? Boolean(field<boolean>(row, "active")) : true,
    months: field<number[]>(row, "months") ?? [], mode: parsed?.mode ?? "all",
    rows: parsed?.rows.length ? parsed.rows : [{ metric: "precip_max_3d", op: ">=", value: "" }], complex: Boolean(row) && !parsed,
    messageEn: message.en ?? "", messageFr: message.fr ?? "",
    others: Object.fromEntries(Object.entries(message).filter(([k]) => k !== "en" && k !== "fr")), i18nKey: field<string | null>(row, "i18nKey") ?? null, base: row ? { message } : {},
  };
}

export function validateAdvice(d: AdviceDraft): AdviceErrors {
  const e: AdviceErrors = {};
  if (!/^[a-z0-9_]{3,40}$/.test(d.code)) e.code = "arCodeBad";
  if (!d.complex && (!d.rows.length || d.rows.some((r) => !r.value.trim() || !Number.isFinite(Number(r.value))))) e.rows = "arRowsBad";
  // A rule needs words for farmers: its own message, or a built-in one it already had.
  if (!d.messageEn.trim() && !d.i18nKey) e.messageEn = "arMessageRequired";
  return e;
}

export function adviceBody(d: AdviceDraft): Row {
  const message: L = { ...(d.base.message ?? {}) };
  if (d.messageEn.trim()) message.en = d.messageEn.trim(); else delete message.en;
  if (d.messageFr.trim()) message.fr = d.messageFr.trim(); else delete message.fr;
  for (const [k, v] of Object.entries(d.others)) if (v.trim()) message[k] = v.trim(); else delete message[k];
  return {
    country_iso2: d.country || null, commodity_id: d.commodityId || null, code: d.code, severity: d.severity, active: d.active,
    months: [...d.months].sort((a, b) => a - b), message,
    ...(d.complex ? {} : { condition: conditionFromRows(d.mode, d.rows) }),
  };
}

/** Languages browsers often can't name (Intl.DisplayNames returns nothing for them). */
const LANG_NAMES: L = { dag: "Dagbani" };

const select = "h-10 w-full rounded-xl border border-border bg-background px-3 text-sm";
const area = "w-full rounded-xl border border-border bg-background p-3 text-sm";

/**
 * Admin → Catalogue → agro_advice_rules: weather advice shown to farmers when the coming week's forecast matches.
 * The condition is built from rows instead of JSON, and the advice text is written here (with live figures).
 */
export function AdviceRuleForm({ row, onClose, onJson }: { row: Row | null; onClose: () => void; onJson: () => void }) {
  const t = useTranslations("adm");
  const locale = useLocale();
  const fb = useFeedback();
  const problem = useProblemMessage();
  const countries = useCountries();
  const [d, setD] = useState(() => adviceDraft(row, countries.data?.[0]?.iso2 ?? "GH"));
  const [errors, setErrors] = useState<AdviceErrors>({});
  const commodities = useCommodities(d.country || "GH");
  const muts = useTableMutations("agro_advice_rules");
  const set = <K extends keyof AdviceDraft>(k: K, v: AdviceDraft[K]) => setD((x) => ({ ...x, [k]: v }));
  const setRow = (i: number, patch: Partial<CondRow>) => setD((x) => ({ ...x, rows: x.rows.map((r, j) => (j === i ? { ...r, ...patch } : r)) }));
  const err = (k: string | undefined) => (k ? <FieldError>{t(k)}</FieldError> : null);
  const langs = translationLangs(countries.data ?? [], d.country, d.others);
  const langName = (l: string) => {
    let n: string | undefined;
    try { n = new Intl.DisplayNames([locale], { type: "language", fallback: "none" }).of(l); } catch { n = undefined; }
    n = n && n.toLowerCase() !== l ? n : LANG_NAMES[l];
    return n ? `${n} (${l})` : l;
  };
  const monthName = (m: number) => new Intl.DateTimeFormat(locale, { month: "short", timeZone: "UTC" }).format(new Date(Date.UTC(2026, m - 1, 1)));

  const save = () => {
    const e = validateAdvice(d);
    setErrors(e);
    if (Object.keys(e).length) { fb.error(t("frFix")); return; }
    const body = adviceBody(d);
    const done = { onSuccess: () => { fb.success(d.active ? t("arSavedActive") : t("arSavedOff")); onClose(); }, onError: (x: unknown) => fb.error(problem(x as never)) };
    if (row) muts.update.mutate({ id: String(field(row, "id")), body }, done); else muts.create.mutate(body, done);
  };

  return (
    <Dialog.Root open onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/40" />
        <Dialog.Content className="fixed start-1/2 top-1/2 z-50 flex max-h-[92vh] w-[min(52rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col rounded-2xl border border-border bg-card shadow-xl rtl:translate-x-1/2">
          <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
            <Dialog.Title className="text-lg font-semibold">{row ? t("arEditTitle") : t("arNewTitle")}</Dialog.Title>
            <div className="flex items-center gap-1">
              <Button type="button" variant="ghost" size="sm" onClick={onJson}><Code2 aria-hidden className="size-4" />{t("frAsJson")}</Button>
              <Dialog.Close className="rounded-lg p-1.5 hover:bg-muted" aria-label={t("cancel")}><X className="size-4" /></Dialog.Close>
            </div>
          </div>
          <Dialog.Description className="px-5 pt-3 text-sm text-muted-fg">{t("arIntro")}</Dialog.Description>

          <div className="space-y-6 overflow-y-auto px-5 py-4">
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-1"><Label htmlFor="ar-code">{t("arCode")}</Label>
                <Input id="ar-code" value={d.code} onChange={(e) => set("code", e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "_"))} placeholder="flood_watch" className="font-mono" aria-invalid={Boolean(errors.code)} />{err(errors.code)}</div>
              <div className="space-y-1"><Label htmlFor="ar-severity">{t("arSeverity")}</Label>
                <select id="ar-severity" className={select} value={d.severity} onChange={(e) => set("severity", e.target.value)}>
                  {SEVERITIES.map((s) => <option key={s} value={s}>{t(`arSeverity_${s}`)}</option>)}
                </select></div>
              <label className="flex items-center gap-2 self-end pb-2.5 text-sm">
                <input type="checkbox" className="size-4 accent-[var(--brand)]" checked={d.active} onChange={(e) => set("active", e.target.checked)} />{t("arActive")}
              </label>
              <div className="space-y-1"><Label htmlFor="ar-country">{t("country")}</Label>
                <select id="ar-country" className={select} value={d.country} onChange={(e) => setD((x) => ({ ...x, country: e.target.value, commodityId: "" }))}>
                  <option value="">{t("pdAllCountries")}</option>
                  {(countries.data ?? []).map((c) => <option key={c.iso2} value={c.iso2}>{pick(c.name, locale) || c.iso2}</option>)}
                </select></div>
              <div className="space-y-1 sm:col-span-2"><Label htmlFor="ar-crop">{t("cgCrop")}</Label>
                <select id="ar-crop" className={select} value={d.commodityId} onChange={(e) => set("commodityId", e.target.value)}>
                  <option value="">{t("arAllCrops")}</option>
                  {(commodities.data?.data ?? []).map((c) => <option key={c.id} value={c.id}>{pick(c.name, locale)}</option>)}
                </select></div>
            </div>

            <fieldset className="space-y-3">
              <legend className="mb-1 text-sm font-semibold">{t("arWhen")}</legend>
              {d.complex ? <p className="rounded-xl bg-muted p-3 text-sm">{t("arComplex")}</p> : (
                <>
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span>{t("arShowWhen")}</span>
                    <select aria-label={t("arMode")} className="h-9 rounded-xl border border-border bg-background px-2 text-sm" value={d.mode} onChange={(e) => set("mode", e.target.value as "all" | "any")}>
                      <option value="all">{t("arMode_all")}</option><option value="any">{t("arMode_any")}</option>
                    </select>
                    <span>{t("arOfThese")}</span>
                  </div>
                  <ol className="space-y-2">
                    {d.rows.map((r, i) => (
                      <li key={i} className="grid gap-2 sm:grid-cols-[1fr_9rem_8rem_auto] sm:items-center">
                        <select aria-label={t("arMeasure", { n: i + 1 })} className={select} value={r.metric} onChange={(e) => setRow(i, { metric: e.target.value })}>
                          {METRICS.map((m) => <option key={m} value={m}>{t(`arMetric_${m}`)}</option>)}
                        </select>
                        <select aria-label={t("arComparison", { n: i + 1 })} className={select} value={r.op} onChange={(e) => setRow(i, { op: e.target.value })}>
                          {OPS.map((o) => <option key={o} value={o}>{t(`arOp_${{ ">=": "gte", "<=": "lte", ">": "gt", "<": "lt", "==": "eq" }[o]}`)}</option>)}
                        </select>
                        <Input aria-label={t("arValue", { n: i + 1 })} inputMode="decimal" value={r.value} onChange={(e) => setRow(i, { value: e.target.value })} aria-invalid={Boolean(errors.rows) && !r.value.trim()} />
                        <button type="button" onClick={() => setD((x) => ({ ...x, rows: x.rows.filter((_, j) => j !== i) }))} disabled={d.rows.length === 1}
                          className="justify-self-start rounded-lg p-2 text-down hover:bg-down/10 disabled:opacity-40" aria-label={t("arRemoveRow", { n: i + 1 })}><Trash2 aria-hidden className="size-4" /></button>
                      </li>
                    ))}
                  </ol>
                  {err(errors.rows)}
                  <Button type="button" variant="outline" size="sm" onClick={() => setD((x) => ({ ...x, rows: [...x.rows, { metric: "temp_max", op: ">=", value: "" }] }))}>
                    <Plus aria-hidden className="size-4" />{t("arAddRow")}
                  </Button>
                </>
              )}
            </fieldset>

            <fieldset>
              <legend className="mb-1 text-sm font-semibold">{t("arMonths")}</legend>
              <p className="mb-2 text-xs text-muted-fg">{t("arMonthsHint")}</p>
              <ul className="grid grid-cols-4 gap-x-4 gap-y-1.5 sm:grid-cols-6">
                {Array.from({ length: 12 }, (_, k) => k + 1).map((m) => (
                  <li key={m}><label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" className="size-4 accent-[var(--brand)]" checked={d.months.includes(m)}
                      onChange={(e) => set("months", e.target.checked ? [...d.months, m] : d.months.filter((x) => x !== m))} />{monthName(m)}
                  </label></li>
                ))}
              </ul>
            </fieldset>

            <fieldset className="space-y-2">
              <legend className="mb-1 text-sm font-semibold">{t("arMessage")}</legend>
              <p className="text-xs text-muted-fg">{d.i18nKey && !d.messageEn.trim() ? t("arBuiltIn", { key: d.i18nKey }) : t("arMessageHint")}</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1"><Label htmlFor="ar-msg">{t("pdEnglish")}{d.i18nKey ? ` ${t("pdOptional")}` : ""}</Label>
                  <textarea id="ar-msg" rows={3} className={area} value={d.messageEn} onChange={(e) => set("messageEn", e.target.value)} placeholder={t("arMessageExample")} aria-invalid={Boolean(errors.messageEn)} />{err(errors.messageEn)}</div>
                <div className="space-y-1"><Label htmlFor="ar-msg-fr">{t("pdFrench")} {t("pdOptional")}</Label>
                  <textarea id="ar-msg-fr" rows={3} className={area} value={d.messageFr} onChange={(e) => set("messageFr", e.target.value)} /></div>
              </div>
              {langs.length ? (
                <div className="space-y-2 pt-2">
                  <h3 className="text-sm font-semibold">{t("arTranslations")}</h3>
                  <p className="text-xs text-muted-fg">{t("arTranslationsHint")}</p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {langs.map((l) => (
                      <div key={l} className="space-y-1"><Label htmlFor={`ar-msg-${l}`}>{langName(l)} {t("pdOptional")}</Label>
                        <textarea id={`ar-msg-${l}`} lang={l} rows={3} className={area} value={d.others[l] ?? ""} onChange={(e) => set("others", { ...d.others, [l]: e.target.value })} /></div>
                    ))}
                  </div>
                </div>
              ) : null}
            </fieldset>
          </div>

          <div className="flex justify-end gap-2 border-t border-border px-5 py-4">
            <Dialog.Close asChild><Button variant="ghost" size="sm">{t("cancel")}</Button></Dialog.Close>
            <Button size="sm" onClick={save} disabled={muts.create.isPending || muts.update.isPending}>{t("save")}</Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
