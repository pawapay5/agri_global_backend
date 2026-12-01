"use client";
import { Code2, ImagePlus, Trash2, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Dialog } from "radix-ui";
import { useRef, useState } from "react";
import { useFeedback, useProblemMessage } from "@/components/feedback/feedback";
import { Button, FieldError, Input, Label } from "@/components/ui/primitives";
import { field, useCountries, usePestPhotos, useTableMutations, type Row } from "@/lib/api/admin";
import { useCommodities } from "@/lib/api/queries";
import { pick } from "@/lib/utils";

export const KINDS = ["pest", "disease", "weed", "deficiency"] as const;
/** The localised text sections of an entry, as stored (column name → form key). */
export const SECTIONS = [["symptoms", "symptoms"], ["organic_control", "organic"], ["chemical_control", "chemical"], ["prevention", "prevention"]] as const;

type L = Record<string, string>;
type Section = (typeof SECTIONS)[number][1];
export interface PestDraft {
  country: string; kind: string; nameEn: string; nameFr: string; scientificName: string; commodityIds: string[];
  text: Record<Section, { en: string; fr: string }>;
  /** Stored maps, so languages the form doesn't show (e.g. Twi) survive an edit. */
  base: Partial<Record<"name" | (typeof SECTIONS)[number][0], L>>;
}
export type PestErrors = Partial<Record<"nameEn" | "symptomsEn" | "kind", string>>;

export function validatePest(d: PestDraft): PestErrors {
  const e: PestErrors = {};
  if (!(KINDS as readonly string[]).includes(d.kind)) e.kind = "pdKindRequired";
  if (d.nameEn.trim().length < 2) e.nameEn = "pdNameRequired";
  if (d.text.symptoms.en.trim().length < 10) e.symptomsEn = "pdSymptomsRequired";
  return e;
}

const loc = (base: L | undefined, en: string, fr: string): L => {
  const out: L = { ...(base ?? {}) };
  if (en.trim()) out.en = en.trim(); else delete out.en;
  if (fr.trim()) out.fr = fr.trim(); else delete out.fr;
  return out;
};

/** The row the API stores (column names). Photos are managed separately and never sent from here. */
export function pestBody(d: PestDraft): Row {
  const body: Row = {
    country_iso2: d.country || null, kind: d.kind, name: loc(d.base.name, d.nameEn, d.nameFr),
    scientific_name: d.scientificName.trim() || null, commodity_ids: d.commodityIds,
  };
  for (const [col, key] of SECTIONS) body[col] = loc(d.base[col], d.text[key].en, d.text[key].fr);
  return body;
}

export function pestDraftFromRow(row: Row | null, country: string): PestDraft {
  const m = (k: string) => (field<L>(row, k) ?? {}) as L;
  const text = Object.fromEntries(SECTIONS.map(([col, key]) => [key, { en: m(col).en ?? "", fr: m(col).fr ?? "" }])) as PestDraft["text"];
  return {
    country: row ? (field<string | null>(row, "countryIso2") ?? "") : country, kind: field<string>(row, "kind") ?? "pest",
    nameEn: m("name").en ?? "", nameFr: m("name").fr ?? "", scientificName: field<string>(row, "scientificName") ?? "",
    commodityIds: field<string[]>(row, "commodityIds") ?? [], text,
    base: row ? Object.fromEntries([["name", m("name")], ...SECTIONS.map(([col]) => [col, m(col)])]) : {},
  };
}

const select = "h-10 w-full rounded-xl border border-border bg-background px-3 text-sm";
const area = "w-full rounded-xl border border-border bg-background p-3 text-sm";

/**
 * Admin → Catalogue → pest_diseases: a form instead of raw JSON. Saving keeps the entry as a draft; an agronomist signs
 * it off with the tick in the table. Photos can be added once the entry exists (a new entry stays open after saving).
 */
export function PestForm({ row, onClose, onJson }: { row: Row | null; onClose: () => void; onJson: () => void }) {
  const t = useTranslations("adm");
  const locale = useLocale();
  const fb = useFeedback();
  const problem = useProblemMessage();
  const countries = useCountries();
  const [saved, setSaved] = useState<Row | null>(row);
  const [d, setD] = useState<PestDraft>(() => pestDraftFromRow(row, countries.data?.[0]?.iso2 ?? "GH"));
  const [errors, setErrors] = useState<PestErrors>({});
  const commodities = useCommodities(d.country || "GH");
  const muts = useTableMutations("pest_diseases");
  const setText = (key: Section, lang: "en" | "fr", v: string) => setD((x) => ({ ...x, text: { ...x.text, [key]: { ...x.text[key], [lang]: v } } }));
  const err = (k: string | undefined) => (k ? <FieldError>{t(k)}</FieldError> : null);
  const id = saved ? String(field(saved, "id")) : null;

  const save = () => {
    const e = validatePest(d);
    setErrors(e);
    if (Object.keys(e).length) { fb.error(t("frFix")); return; }
    const onError = (x: unknown) => fb.error(problem(x as never));
    if (saved) muts.update.mutate({ id: id!, body: pestBody(d) }, { onSuccess: () => { fb.success(t("pdSaved")); onClose(); }, onError });
    // A new entry stays open so photos can be added straight away.
    else muts.create.mutate(pestBody(d), { onSuccess: (r) => { setSaved(r as Row); fb.success(t("pdCreated")); }, onError });
  };

  return (
    <Dialog.Root open onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/40" />
        <Dialog.Content className="fixed start-1/2 top-1/2 z-50 flex max-h-[92vh] w-[min(52rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col rounded-2xl border border-border bg-card shadow-xl rtl:translate-x-1/2">
          <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
            <Dialog.Title className="text-lg font-semibold">{saved ? t("pdEditTitle") : t("pdNewTitle")}</Dialog.Title>
            <div className="flex items-center gap-1">
              <Button type="button" variant="ghost" size="sm" onClick={onJson}><Code2 aria-hidden className="size-4" />{t("frAsJson")}</Button>
              <Dialog.Close className="rounded-lg p-1.5 hover:bg-muted" aria-label={t("cancel")}><X className="size-4" /></Dialog.Close>
            </div>
          </div>
          <Dialog.Description className="px-5 pt-3 text-sm text-muted-fg">{t("pdIntro")}</Dialog.Description>

          <div className="space-y-6 overflow-y-auto px-5 py-4">
            <fieldset className="grid gap-4 sm:grid-cols-2">
              <legend className="mb-2 text-sm font-semibold">{t("pdWhat")}</legend>
              <div className="space-y-1"><Label htmlFor="pd-kind">{t("pdKind")}</Label>
                <select id="pd-kind" className={select} value={d.kind} onChange={(e) => setD((x) => ({ ...x, kind: e.target.value }))} aria-invalid={Boolean(errors.kind)}>
                  {KINDS.map((k) => <option key={k} value={k}>{t(`pdKind_${k}`)}</option>)}
                </select>{err(errors.kind)}</div>
              <div className="space-y-1"><Label htmlFor="pd-country">{t("country")}</Label>
                <select id="pd-country" className={select} value={d.country} onChange={(e) => setD((x) => ({ ...x, country: e.target.value, commodityIds: [] }))}>
                  <option value="">{t("pdAllCountries")}</option>
                  {(countries.data ?? []).map((c) => <option key={c.iso2} value={c.iso2}>{pick(c.name, locale) || c.iso2}</option>)}
                </select></div>
              <div className="space-y-1"><Label htmlFor="pd-name">{t("pdNameEn")}</Label>
                <Input id="pd-name" value={d.nameEn} onChange={(e) => setD((x) => ({ ...x, nameEn: e.target.value }))} placeholder={t("pdNameExample")} aria-invalid={Boolean(errors.nameEn)} />{err(errors.nameEn)}</div>
              <div className="space-y-1"><Label htmlFor="pd-name-fr">{t("pdNameFr")}</Label>
                <Input id="pd-name-fr" value={d.nameFr} onChange={(e) => setD((x) => ({ ...x, nameFr: e.target.value }))} /></div>
              <div className="space-y-1 sm:col-span-2"><Label htmlFor="pd-sci">{t("pdScientific")}</Label>
                <Input id="pd-sci" value={d.scientificName} onChange={(e) => setD((x) => ({ ...x, scientificName: e.target.value }))} placeholder={t("pdScientificExample")} className="italic" /></div>
            </fieldset>

            <fieldset>
              <legend className="mb-2 text-sm font-semibold">{t("pdCrops")}</legend>
              <p className="mb-2 text-xs text-muted-fg">{t("pdCropsHint")}</p>
              <ul className="grid gap-x-4 gap-y-1.5 sm:grid-cols-3">
                {(commodities.data?.data ?? []).map((c) => (
                  <li key={c.id}><label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" className="size-4 accent-[var(--brand)]" checked={d.commodityIds.includes(c.id!)}
                      onChange={(e) => setD((x) => ({ ...x, commodityIds: e.target.checked ? [...x.commodityIds, c.id!] : x.commodityIds.filter((y) => y !== c.id) }))} />
                    {pick(c.name, locale)}
                  </label></li>
                ))}
              </ul>
            </fieldset>

            {SECTIONS.map(([, key]) => (
              <fieldset key={key} className="grid gap-3 sm:grid-cols-2">
                <legend className="mb-1 text-sm font-semibold">{t(`pd_${key}`)}</legend>
                {key === "chemical" ? <p className="text-xs text-muted-fg sm:col-span-2">{t("pdChemicalHint")}</p> : null}
                <div className="space-y-1"><Label htmlFor={`pd-${key}`}>{t("pdEnglish")}{key === "symptoms" ? "" : ` ${t("pdOptional")}`}</Label>
                  <textarea id={`pd-${key}`} rows={4} className={area} value={d.text[key].en} onChange={(e) => setText(key, "en", e.target.value)}
                    aria-invalid={key === "symptoms" && Boolean(errors.symptomsEn)} />{key === "symptoms" ? err(errors.symptomsEn) : null}</div>
                <div className="space-y-1"><Label htmlFor={`pd-${key}-fr`}>{t("pdFrench")} {t("pdOptional")}</Label>
                  <textarea id={`pd-${key}-fr`} rows={4} className={area} value={d.text[key].fr} onChange={(e) => setText(key, "fr", e.target.value)} /></div>
              </fieldset>
            ))}

            <fieldset>
              <legend className="mb-2 text-sm font-semibold">{t("pdPhotos")}</legend>
              {id ? <Photos id={id} /> : <p className="rounded-xl bg-muted p-3 text-sm text-muted-fg">{t("pdPhotosAfterSave")}</p>}
            </fieldset>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-5 py-4">
            <p className="text-xs text-muted-fg">{t("frDraftNote")}</p>
            <div className="flex gap-2">
              <Dialog.Close asChild><Button variant="ghost" size="sm">{saved && !row ? t("pdDone") : t("cancel")}</Button></Dialog.Close>
              <Button size="sm" onClick={save} disabled={muts.create.isPending || muts.update.isPending}>{t("save")}</Button>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Photos({ id }: { id: string }) {
  const t = useTranslations("adm");
  const fb = useFeedback();
  const problem = useProblemMessage();
  const photos = usePestPhotos(id);
  const file = useRef<HTMLInputElement>(null);
  const [caption, setCaption] = useState("");
  const [credit, setCredit] = useState("");
  const list = photos.list.data?.photos ?? [];

  const upload = (f: File | undefined) => {
    if (!f) return;
    if (f.size > 10 * 1024 * 1024) { fb.error(t("pdPhotoTooBig")); return; }
    photos.add.mutate({ file: f, caption, credit }, {
      onSuccess: () => { setCaption(""); fb.success(t("pdPhotoAdded")); },
      onError: (x) => fb.error(problem(x as never)),
    });
    if (file.current) file.current.value = "";
  };

  return (
    <div className="space-y-3">
      {list.length ? (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {list.map((p) => (
            <li key={p.index} className="space-y-1">
              <div className="relative aspect-[4/3] overflow-hidden rounded-lg border border-border bg-muted">
                {/* eslint-disable-next-line @next/next/no-img-element -- our storage, already resized */}
                {p.urls.thumb ? <img src={p.urls.thumb} alt={p.caption?.en ?? ""} className="size-full object-cover" /> : null}
                <button type="button" onClick={() => photos.remove.mutate(p.index, { onError: (x) => fb.error(problem(x as never)) })} disabled={photos.remove.isPending}
                  className="absolute end-1.5 top-1.5 rounded-md border border-border bg-card p-1 text-down shadow-sm hover:bg-muted" aria-label={t("pdRemovePhoto", { n: p.index + 1 })}>
                  <Trash2 aria-hidden className="size-3.5" />
                </button>
              </div>
              {p.caption?.en || p.credit ? <p className="text-xs text-muted-fg">{p.caption?.en}{p.credit ? ` · ${p.credit}` : ""}</p> : null}
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-muted-fg">{t("pdNoPhotos")}</p>}
      <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <div className="space-y-1"><Label htmlFor="pd-caption">{t("pdCaption")}</Label><Input id="pd-caption" value={caption} maxLength={200} onChange={(e) => setCaption(e.target.value)} /></div>
        <div className="space-y-1"><Label htmlFor="pd-credit">{t("pdCredit")}</Label><Input id="pd-credit" value={credit} maxLength={120} onChange={(e) => setCredit(e.target.value)} placeholder={t("pdCreditExample")} /></div>
        <div>
          <input ref={file} id="pd-photo" type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(e) => upload(e.target.files?.[0])} />
          <Button type="button" variant="outline" onClick={() => file.current?.click()} disabled={photos.add.isPending || list.length >= 8}>
            <ImagePlus aria-hidden className="size-4" />{photos.add.isPending ? t("pdUploading") : t("pdAddPhoto")}
          </Button>
        </div>
      </div>
      <p className="text-xs text-muted-fg">{t("pdPhotoHint")}</p>
    </div>
  );
}
