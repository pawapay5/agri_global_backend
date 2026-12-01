"use client";
import { Code2, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Dialog } from "radix-ui";
import { useEffect, useState } from "react";
import { useFeedback, useProblemMessage } from "@/components/feedback/feedback";
import { Button, FieldError, Input, Label } from "@/components/ui/primitives";
import { field, useAdminTable, useCountries, useTableMutations, type AdminTable, type Row } from "@/lib/api/admin";
import { useRegions } from "@/lib/api/queries";
import { pick } from "@/lib/utils";

/**
 * One form engine for the simpler reference and content tables: each table is a short list of field specs (below),
 * and the engine renders, validates and saves them in the column format the admin API expects. Codes that other data
 * refers to can't be changed after creation. "Edit as JSON" stays available for anything unusual.
 */
type Ref = "commodities" | "units" | "commodity_categories" | "regions";
export type FieldSpec =
  | { key: string; kind: "code"; pattern?: "slug" }
  | { key: string; kind: "text"; required?: boolean; url?: boolean; placeholder?: string }
  | { key: string; kind: "number"; required?: boolean; min?: number; max?: number; integer?: boolean; positive?: boolean; default?: number }
  | { key: string; kind: "bool"; default?: boolean }
  | { key: string; kind: "localized"; required?: boolean; rows?: number }
  | { key: string; kind: "select"; options: readonly string[]; required?: boolean }
  | { key: string; kind: "ref"; ref: Ref; required?: boolean }
  | { key: "country_iso2"; kind: "country"; allowAll?: boolean }
  | { key: string; kind: "months" }
  | { key: string; kind: "weekdays" }
  | { key: string; kind: "date"; required?: boolean }
  | { key: string; kind: "tags" }
  | { key: string; kind: "json" }
  | { key: "geo"; kind: "geo"; required?: boolean }
  | { key: string; kind: "published" };

export const SCHEMAS: Partial<Record<AdminTable, FieldSpec[]>> = {
  help_articles: [
    { key: "slug", kind: "code", pattern: "slug" }, { key: "country_iso2", kind: "country", allowAll: true },
    { key: "title", kind: "localized", required: true }, { key: "body", kind: "localized", required: true, rows: 10 },
    { key: "tags", kind: "tags" }, { key: "published_at", kind: "published" },
  ],
  commodity_categories: [
    { key: "code", kind: "code" }, { key: "name", kind: "localized", required: true },
    { key: "icon", kind: "text", placeholder: "wheat" }, { key: "sort_order", kind: "number", integer: true, default: 0 },
  ],
  commodities: [
    { key: "code", kind: "code" }, { key: "name", kind: "localized", required: true },
    { key: "category_id", kind: "ref", ref: "commodity_categories", required: true }, { key: "default_unit", kind: "ref", ref: "units", required: true },
    { key: "perishability", kind: "select", options: ["low", "medium", "high"], required: true },
    { key: "shelf_life_days", kind: "number", integer: true, min: 0, max: 3650 }, { key: "hs_code", kind: "text", placeholder: "1005.90" },
    { key: "active", kind: "bool", default: true },
  ],
  varieties: [{ key: "commodity_id", kind: "ref", ref: "commodities", required: true }, { key: "code", kind: "code" }, { key: "name", kind: "localized", required: true }],
  units: [
    { key: "code", kind: "code" }, { key: "name", kind: "localized", required: true },
    { key: "kind", kind: "select", options: ["mass", "volume", "count", "package"], required: true }, { key: "kg_factor", kind: "number", positive: true },
  ],
  commodity_unit_conversions: [
    { key: "commodity_id", kind: "ref", ref: "commodities", required: true }, { key: "unit_code", kind: "ref", ref: "units", required: true },
    { key: "country_iso2", kind: "country", allowAll: true }, { key: "kg_factor", kind: "number", required: true, positive: true },
  ],
  markets: [
    { key: "country_iso2", kind: "country" }, { key: "region_id", kind: "ref", ref: "regions" }, { key: "code", kind: "code" },
    { key: "name", kind: "localized", required: true },
    { key: "type", kind: "select", options: ["retail", "wholesale", "farm_gate", "rural_periodic", "urban_daily", "border", "export_hub"], required: true },
    { key: "geo", kind: "geo", required: true }, { key: "operating_days", kind: "weekdays" }, { key: "aliases", kind: "tags" }, { key: "active", kind: "bool", default: true },
  ],
  regions: [
    { key: "country_iso2", kind: "country" }, { key: "parent_id", kind: "ref", ref: "regions" }, { key: "code", kind: "code" },
    { key: "name", kind: "localized", required: true }, { key: "level", kind: "number", required: true, integer: true, min: 1, max: 4, default: 1 },
  ],
  data_sources: [
    { key: "country_iso2", kind: "country", allowAll: true }, { key: "code", kind: "code" }, { key: "name", kind: "text", required: true },
    { key: "kind", kind: "select", options: ["api", "csv_url", "scrape", "crowd", "enumerator", "manual"], required: true },
    { key: "url", kind: "text", url: true, placeholder: "https://" }, { key: "licence", kind: "text" },
    { key: "trust_weight", kind: "number", min: 0, max: 1, default: 1 }, { key: "config", kind: "json" }, { key: "active", kind: "bool", default: true },
  ],
  crop_calendars: [
    { key: "country_iso2", kind: "country" }, { key: "commodity_id", kind: "ref", ref: "commodities", required: true }, { key: "region_id", kind: "ref", ref: "regions" },
    { key: "planting_months", kind: "months" }, { key: "harvest_months", kind: "months" }, { key: "lean_months", kind: "months" },
  ],
  holidays: [{ key: "country_iso2", kind: "country" }, { key: "day", kind: "date", required: true }, { key: "name", kind: "localized", required: true }],
  fertiliser_products: [
    { key: "country_iso2", kind: "country" }, { key: "code", kind: "code" }, { key: "name", kind: "localized", required: true },
    { key: "n_pct", kind: "number", min: 0, max: 100, default: 0 }, { key: "p2o5_pct", kind: "number", min: 0, max: 100, default: 0 },
    { key: "k2o_pct", kind: "number", min: 0, max: 100, default: 0 }, { key: "s_pct", kind: "number", min: 0, max: 100, default: 0 },
    { key: "bag_kg", kind: "number", required: true, positive: true, default: 50 }, { key: "organic", kind: "bool" },
  ],
};

type L = Record<string, string>;
type Value = string | boolean | number[] | { en: string; fr: string };
export type Draft = Record<string, Value>;
export type Errors = Record<string, string>;

const CODE_RE = /^[a-z0-9_]{1,40}$/;
const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const URL_RE = /^https?:\/\/[^\s/]+\.[^\s]+$/i;

/** The form's starting values from a stored row (or defaults for a new one). Exported for tests. */
export function draftFor(specs: FieldSpec[], row: Row | null, country: string): Draft {
  const d: Draft = {};
  for (const s of specs) {
    const v = row ? row[s.key] ?? field(row, s.key.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())) : undefined;
    switch (s.kind) {
      case "localized": { const m = (v ?? {}) as L; d[s.key] = { en: m.en ?? "", fr: m.fr ?? "" }; break; }
      case "bool": d[s.key] = row ? Boolean(v) : s.default ?? false; break;
      case "number": d[s.key] = v == null ? (row ? "" : s.default != null ? String(s.default) : "") : String(Number(v)); break;
      case "months": case "weekdays": d[s.key] = ((v ?? []) as number[]).map(Number); break;
      case "tags": d[s.key] = ((v ?? []) as string[]).join(", "); break;
      case "json": d[s.key] = JSON.stringify(v ?? {}, null, 2); break;
      case "date": d[s.key] = v ? String(v).slice(0, 10) : ""; break;
      case "published": d[s.key] = row ? Boolean(v) : true; break;
      case "country": d[s.key] = row ? String(v ?? "") : country; break;
      case "geo": d.lat = row?.lat == null ? "" : String(row.lat); d.lng = row?.lng == null ? "" : String(row.lng); break;
      default: d[s.key] = v == null ? "" : String(v);
    }
  }
  return d;
}

/** Checks a draft; values are message keys in the "adm" namespace. Exported for tests. */
export function validate(specs: FieldSpec[], d: Draft): Errors {
  const e: Errors = {};
  for (const s of specs) {
    const v = d[s.key];
    switch (s.kind) {
      case "code": if (!(s.pattern === "slug" ? SLUG_RE : CODE_RE).test(String(v).trim())) e[s.key] = s.pattern === "slug" ? "sfSlugBad" : "sfCodeBad"; break;
      case "text":
        if (s.required && !String(v).trim()) e[s.key] = "sfRequired";
        else if (s.url && String(v).trim() && !URL_RE.test(String(v))) e[s.key] = "pgUrlBad";
        break;
      case "localized": if (s.required && !(v as { en: string }).en.trim()) e[s.key] = "sfEnglishRequired"; break;
      case "select": case "ref": case "date": if ("required" in s && s.required && !String(v)) e[s.key] = "sfRequired"; break;
      case "number": {
        const t = String(v).trim();
        if (!t) { if (s.required) e[s.key] = "sfRequired"; break; }
        const n = Number(t);
        if (!Number.isFinite(n) || (s.integer && !Number.isInteger(n)) || (s.positive && n <= 0) || (s.min != null && n < s.min) || (s.max != null && n > s.max)) e[s.key] = "sfNumberBad";
        break;
      }
      case "json": try { const p = JSON.parse(String(v) || "{}"); if (!p || typeof p !== "object" || Array.isArray(p)) e[s.key] = "jsonObject"; } catch { e[s.key] = "sfJsonBad"; } break;
      case "geo": {
        const la = String(d.lat).trim(), lo = String(d.lng).trim();
        if (!la && !lo) { if (s.required) e.geo = "sfGeoRequired"; break; }
        if (!la || !lo || !(Math.abs(Number(la)) <= 90) || !(Math.abs(Number(lo)) <= 180)) e.geo = "spLocationBad";
        break;
      }
    }
  }
  return e;
}

/** The row to send (column names), keeping translations the form doesn't show. Codes aren't sent when editing. */
export function bodyFor(specs: FieldSpec[], d: Draft, row: Row | null): Row {
  const out: Row = {};
  for (const s of specs) {
    const v = d[s.key];
    switch (s.kind) {
      case "code": if (!row) out[s.key] = String(v).trim(); break;
      case "localized": {
        const base = { ...((row?.[s.key] ?? {}) as L) }; const p = v as { en: string; fr: string };
        if (p.en.trim()) base.en = p.en.trim(); else delete base.en;
        if (p.fr.trim()) base.fr = p.fr.trim(); else delete base.fr;
        out[s.key] = base; break;
      }
      case "number": out[s.key] = String(v).trim() ? Number(v) : null; break;
      case "bool": out[s.key] = Boolean(v); break;
      case "months": case "weekdays": out[s.key] = [...(v as number[])].sort((a, b) => a - b); break;
      case "tags": out[s.key] = String(v).split(",").map((x) => x.trim()).filter(Boolean); break;
      case "json": out[s.key] = JSON.parse(String(v) || "{}"); break;
      case "country": case "ref": case "select": case "date": case "text": out[s.key] = String(v).trim() || null; break;
      case "geo": out.lat = String(d.lat).trim() ? Number(d.lat) : null; out.lng = String(d.lng).trim() ? Number(d.lng) : null; break;
      case "published": {
        // Keep the original publication time when it stays published; set it now when first published.
        const was = row?.[s.key] as string | null | undefined;
        out[s.key] = v ? (was ?? new Date().toISOString()) : null; break;
      }
    }
  }
  return out;
}

/** Every row of a lookup table (the admin API pages by 50). */
function useAllRows(table: AdminTable) {
  const q = useAdminTable(table, "");
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = q;
  const pages = q.data?.pages.length ?? 0;
  useEffect(() => { if (hasNextPage && !isFetchingNextPage && pages < 20) void fetchNextPage(); }, [hasNextPage, isFetchingNextPage, fetchNextPage, pages]);
  return (q.data?.pages.flatMap((p) => p.data) ?? []) as Row[];
}

const select = "h-10 w-full rounded-xl border border-border bg-background px-3 text-sm";
const area = "w-full rounded-xl border border-border bg-background p-3 text-sm";

export function SchemaForm({ table, row, onClose, onJson }: { table: AdminTable; row: Row | null; onClose: () => void; onJson: () => void }) {
  const specs = SCHEMAS[table]!;
  const t = useTranslations("adm");
  const locale = useLocale();
  const fb = useFeedback();
  const problem = useProblemMessage();
  const countries = useCountries();
  const [d, setD] = useState<Draft>(() => draftFor(specs, row, countries.data?.[0]?.iso2 ?? "GH"));
  const [errors, setErrors] = useState<Errors>({});
  const muts = useTableMutations(table);
  const needs = new Set(specs.flatMap((s) => (s.kind === "ref" ? [s.ref] : [])));
  const commodities = useAllRows(needs.has("commodities") ? "commodities" : "units");
  const units = useAllRows("units");
  const categories = useAllRows(needs.has("commodity_categories") ? "commodity_categories" : "units");
  const regions = useRegions(String(d.country_iso2 || "GH"));
  const set = (k: string, v: Value) => setD((x) => ({ ...x, [k]: v }));
  const err = (k: string) => (errors[k] ? <FieldError>{t(errors[k]!)}</FieldError> : null);
  const label = (k: string) => t(`sf_${k}`);
  const hint = (k: string) => (t.has(`sfHint_${table}_${k}`) ? <p className="text-xs text-muted-fg">{t(`sfHint_${table}_${k}` as "sfRequired")}</p> : null);
  const name = (r: Row) => pick(field<L>(r, "name"), locale) || String(field(r, "code") ?? "");
  const refOptions = (ref: Ref): { value: string; label: string }[] => {
    if (ref === "regions") return (regions.data ?? []).filter((r) => r.id !== field(row, "id")).map((r) => ({ value: r.id!, label: pick(r.name, locale) }));
    const rows = ref === "commodities" ? commodities : ref === "units" ? units : categories;
    return rows.map((r) => ({ value: String(field(r, ref === "units" ? "code" : "id")), label: name(r) })).sort((a, b) => a.label.localeCompare(b.label));
  };
  const monthName = (m: number) => new Intl.DateTimeFormat(locale, { month: "short", timeZone: "UTC" }).format(new Date(Date.UTC(2026, m - 1, 1)));
  const dayName = (n: number) => new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" }).format(new Date(Date.UTC(2026, 10, 1 + n))); // 1 Nov 2026 is a Sunday, so n = 1 is Monday

  const save = () => {
    const e = validate(specs, d);
    setErrors(e);
    if (Object.keys(e).length) { fb.error(t("frFix")); return; }
    const body = bodyFor(specs, d, row);
    const pk = table === "units" ? "code" : "id";
    const done = { onSuccess: () => { fb.success(row ? t("saved") : t("created")); onClose(); }, onError: (x: unknown) => fb.error(problem(x as never)) };
    if (row) muts.update.mutate({ id: String(field(row, pk)), body }, done); else muts.create.mutate(body, done);
  };

  const render = (s: FieldSpec) => {
    const id = `sf-${s.key}`;
    const v = d[s.key];
    switch (s.kind) {
      case "code":
        return (
          <div key={s.key} className="space-y-1"><Label htmlFor={id}>{label(s.key)}</Label>
            <Input id={id} className="font-mono" value={String(v)} disabled={Boolean(row)} aria-invalid={Boolean(errors[s.key])}
              onChange={(e) => set(s.key, s.pattern === "slug" ? e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-") : e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "_"))} />
            {row ? <p className="text-xs text-muted-fg">{t("sfCodeLocked")}</p> : hint(s.key)}{err(s.key)}</div>
        );
      case "text":
        return <div key={s.key} className="space-y-1"><Label htmlFor={id}>{label(s.key)}{s.required ? "" : ` ${t("pdOptional")}`}</Label>
          <Input id={id} type={s.url ? "url" : "text"} value={String(v)} placeholder={s.placeholder} onChange={(e) => set(s.key, e.target.value)} aria-invalid={Boolean(errors[s.key])} />{hint(s.key)}{err(s.key)}</div>;
      case "number":
        return <div key={s.key} className="space-y-1"><Label htmlFor={id}>{label(s.key)}{s.required ? "" : ` ${t("pdOptional")}`}</Label>
          <Input id={id} inputMode="decimal" value={String(v)} onChange={(e) => set(s.key, e.target.value)} aria-invalid={Boolean(errors[s.key])} />{hint(s.key)}{err(s.key)}</div>;
      case "bool":
        return <label key={s.key} className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" className="size-4 accent-[var(--brand)]" checked={Boolean(v)} onChange={(e) => set(s.key, e.target.checked)} />{label(s.key)}</label>;
      case "published":
        return <label key={s.key} className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" className="size-4 accent-[var(--brand)]" checked={Boolean(v)} onChange={(e) => set(s.key, e.target.checked)} />{t("sfPublished")}</label>;
      case "date":
        return <div key={s.key} className="space-y-1"><Label htmlFor={id}>{label(s.key)}</Label>
          <Input id={id} type="date" value={String(v)} onChange={(e) => set(s.key, e.target.value)} aria-invalid={Boolean(errors[s.key])} />{err(s.key)}</div>;
      case "select":
        return <div key={s.key} className="space-y-1"><Label htmlFor={id}>{label(s.key)}</Label>
          <select id={id} className={select} value={String(v)} onChange={(e) => set(s.key, e.target.value)} aria-invalid={Boolean(errors[s.key])}>
            <option value="">{t("sfChoose")}</option>
            {s.options.map((o) => <option key={o} value={o}>{t.has(`sfOpt_${s.key}_${o}`) ? t(`sfOpt_${s.key}_${o}` as "sfRequired") : o}</option>)}
          </select>{hint(s.key)}{err(s.key)}</div>;
      case "ref":
        return <div key={s.key} className="space-y-1"><Label htmlFor={id}>{label(s.key)}{s.required ? "" : ` ${t("pdOptional")}`}</Label>
          <select id={id} className={select} value={String(v)} onChange={(e) => set(s.key, e.target.value)} aria-invalid={Boolean(errors[s.key])}>
            <option value="">{s.required ? t("sfChoose") : t("sfNone")}</option>
            {refOptions(s.ref).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>{hint(s.key)}{err(s.key)}</div>;
      case "country":
        return <div key={s.key} className="space-y-1"><Label htmlFor={id}>{t("country")}</Label>
          <select id={id} className={select} value={String(v)} onChange={(e) => set(s.key, e.target.value)}>
            {s.allowAll ? <option value="">{t("pdAllCountries")}</option> : null}
            {(countries.data ?? []).map((c) => <option key={c.iso2} value={c.iso2}>{pick(c.name, locale) || c.iso2}</option>)}
          </select></div>;
      case "localized": {
        const p = v as { en: string; fr: string };
        const box = (lang: "en" | "fr") => {
          const props = { id: `${id}-${lang}`, value: p[lang], onChange: (e: { target: { value: string } }) => set(s.key, { ...p, [lang]: e.target.value }), "aria-invalid": lang === "en" && Boolean(errors[s.key]) };
          return s.rows ? <textarea {...props} rows={s.rows} className={`${area} font-mono`} /> : <Input {...props} />;
        };
        return (
          <div key={s.key} className="grid gap-3 sm:col-span-full sm:grid-cols-2">
            <div className="space-y-1"><Label htmlFor={`${id}-en`}>{label(s.key)} ({t("pdEnglish")}){s.required ? "" : ` ${t("pdOptional")}`}</Label>{box("en")}{err(s.key)}</div>
            <div className="space-y-1"><Label htmlFor={`${id}-fr`}>{label(s.key)} ({t("pdFrench")}) {t("pdOptional")}</Label>{box("fr")}</div>
            {s.rows ? <p className="text-xs text-muted-fg sm:col-span-2">{t("cgMarkdownHint")}</p> : null}
          </div>
        );
      }
      case "months": case "weekdays": {
        // Months 1-12; weekdays are ISO (1 = Monday … 7 = Sunday), as the country packs store them.
        const list = s.kind === "months" ? Array.from({ length: 12 }, (_, k) => k + 1) : Array.from({ length: 7 }, (_, k) => k + 1);
        const chosen = v as number[];
        return (
          <fieldset key={s.key} className="sm:col-span-full">
            <legend className="mb-1.5 text-sm font-medium">{label(s.key)}</legend>
            <ul className="flex flex-wrap gap-x-4 gap-y-1.5">
              {list.map((n) => (
                <li key={n}><label className="flex items-center gap-1.5 text-sm">
                  <input type="checkbox" className="size-4 accent-[var(--brand)]" checked={chosen.includes(n)} onChange={(e) => set(s.key, e.target.checked ? [...chosen, n] : chosen.filter((x) => x !== n))} />
                  {s.kind === "months" ? monthName(n) : dayName(n)}
                </label></li>
              ))}
            </ul>{hint(s.key)}
          </fieldset>
        );
      }
      case "tags":
        return <div key={s.key} className="space-y-1 sm:col-span-full"><Label htmlFor={id}>{label(s.key)} {t("pdOptional")}</Label>
          <Input id={id} value={String(v)} onChange={(e) => set(s.key, e.target.value)} /><p className="text-xs text-muted-fg">{t("sfTagsHint")}</p>{hint(s.key)}</div>;
      case "json":
        return <div key={s.key} className="space-y-1 sm:col-span-full"><Label htmlFor={id}>{label(s.key)}</Label>
          <textarea id={id} rows={6} spellCheck={false} className={`${area} font-mono text-xs`} value={String(v)} onChange={(e) => set(s.key, e.target.value)} aria-invalid={Boolean(errors[s.key])} />{hint(s.key)}{err(s.key)}</div>;
      case "geo":
        return (
          <fieldset key="geo" className="grid gap-3 sm:col-span-full sm:grid-cols-2">
            <legend className="mb-1 text-sm font-medium">{t("sfLocation")}</legend>
            <div className="space-y-1"><Label htmlFor="sf-lat">{t("spLat")}</Label><Input id="sf-lat" inputMode="decimal" value={String(d.lat)} onChange={(e) => set("lat", e.target.value)} placeholder="7.5833" aria-invalid={Boolean(errors.geo)} /></div>
            <div className="space-y-1"><Label htmlFor="sf-lng">{t("spLng")}</Label><Input id="sf-lng" inputMode="decimal" value={String(d.lng)} onChange={(e) => set("lng", e.target.value)} placeholder="-1.9333" aria-invalid={Boolean(errors.geo)} /></div>
            <p className="text-xs text-muted-fg sm:col-span-2">{t("sfLocationHint")}</p>{err("geo")}
          </fieldset>
        );
    }
  };

  return (
    <Dialog.Root open onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/40" />
        <Dialog.Content className="fixed start-1/2 top-1/2 z-50 flex max-h-[92vh] w-[min(48rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col rounded-2xl border border-border bg-card shadow-xl rtl:translate-x-1/2">
          <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
            <Dialog.Title className="text-lg font-semibold">{t(row ? `sfEdit_${table}` : `sfNew_${table}` as "sfRequired")}</Dialog.Title>
            <div className="flex items-center gap-1">
              <Button type="button" variant="ghost" size="sm" onClick={onJson}><Code2 aria-hidden className="size-4" />{t("frAsJson")}</Button>
              <Dialog.Close className="rounded-lg p-1.5 hover:bg-muted" aria-label={t("cancel")}><X className="size-4" /></Dialog.Close>
            </div>
          </div>
          <Dialog.Description className="px-5 pt-3 text-sm text-muted-fg">{t(`sfIntro_${table}` as "sfRequired")}</Dialog.Description>
          <div className="grid gap-4 overflow-y-auto px-5 py-4 sm:grid-cols-2">{specs.map(render)}</div>
          <div className="flex justify-end gap-2 border-t border-border px-5 py-4">
            <Dialog.Close asChild><Button variant="ghost" size="sm">{t("cancel")}</Button></Dialog.Close>
            <Button size="sm" onClick={save} disabled={muts.create.isPending || muts.update.isPending}>{t("save")}</Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
