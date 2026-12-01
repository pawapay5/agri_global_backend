"use client";
import { Code2, LocateFixed, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Dialog } from "radix-ui";
import { useState } from "react";
import { useFeedback, useProblemMessage } from "@/components/feedback/feedback";
import { Button, FieldError, Input, Label } from "@/components/ui/primitives";
import { field, useCountries, useTableMutations, type Row } from "@/lib/api/admin";
import { useRegions } from "@/lib/api/queries";
import { pick } from "@/lib/utils";

/** The categories the database allows for a supplier (input_suppliers.categories). */
export const CATEGORIES = ["seed", "fertiliser", "agrochemical", "equipment", "feed", "veterinary", "irrigation", "packaging"] as const;
const STATUSES = ["draft", "published", "archived"] as const;

type L = Record<string, string>;
export interface SupplierDraft {
  country: string; name: string; categories: string[]; descEn: string; descFr: string; regionId: string;
  lat: string; lng: string; phone: string; whatsapp: string; website: string; verified: boolean; status: string; base: { description?: L };
}
export type SupplierErrors = Partial<Record<"name" | "categories" | "location" | "phone" | "whatsapp" | "website", string>>;

const phoneOk = (v: string) => /^\+?[0-9][0-9 ]{7,17}$/.test(v.trim());
const urlOk = (v: string) => /^https?:\/\/[^\s/]+\.[^\s]+$/i.test(v.trim());

export function supplierDraft(row: Row | null, country: string): SupplierDraft {
  const d = field<L>(row, "description") ?? {};
  const num = (k: string) => { const v = field<number | null>(row, k); return v == null ? "" : String(Math.round(v * 1e6) / 1e6); };
  return {
    country: field<string>(row, "countryIso2") ?? country, name: field<string>(row, "name") ?? "", categories: field<string[]>(row, "categories") ?? [],
    descEn: d.en ?? "", descFr: d.fr ?? "", regionId: field<string>(row, "regionId") ?? "", lat: num("lat"), lng: num("lng"),
    phone: field<string>(row, "phone") ?? "", whatsapp: field<string>(row, "whatsapp") ?? "", website: field<string>(row, "website") ?? "",
    verified: Boolean(field<boolean>(row, "verified")), status: field<string>(row, "status") ?? "draft", base: row ? { description: d } : {},
  };
}

export function validateSupplier(d: SupplierDraft): SupplierErrors {
  const e: SupplierErrors = {};
  if (d.name.trim().length < 2) e.name = "spNameRequired";
  if (!d.categories.length) e.categories = "spCategoryRequired";
  const la = d.lat.trim(), lo = d.lng.trim();
  if ((la || lo) && (!la || !lo || !(Math.abs(Number(la)) <= 90) || !(Math.abs(Number(lo)) <= 180))) e.location = "spLocationBad";
  if (d.phone.trim() && !phoneOk(d.phone)) e.phone = "spPhoneBad";
  if (d.whatsapp.trim() && !phoneOk(d.whatsapp)) e.whatsapp = "spPhoneBad";
  if (d.website.trim() && !urlOk(d.website)) e.website = "pgUrlBad";
  return e;
}

export function supplierBody(d: SupplierDraft): Row {
  const description: L = { ...(d.base.description ?? {}) };
  if (d.descEn.trim()) description.en = d.descEn.trim(); else delete description.en;
  if (d.descFr.trim()) description.fr = d.descFr.trim(); else delete description.fr;
  return {
    country_iso2: d.country, name: d.name.trim(), categories: d.categories, description, region_id: d.regionId || null,
    lat: d.lat.trim() ? Number(d.lat) : null, lng: d.lng.trim() ? Number(d.lng) : null,
    phone: d.phone.trim() || null, whatsapp: d.whatsapp.trim() || null, website: d.website.trim() || null, verified: d.verified, status: d.status,
  };
}

const select = "h-10 w-full rounded-xl border border-border bg-background px-3 text-sm";

/** Admin → Catalogue → input_suppliers: agro-input dealers farmers can find by category and distance. */
export function SupplierForm({ row, onClose, onJson }: { row: Row | null; onClose: () => void; onJson: () => void }) {
  const t = useTranslations("adm");
  const locale = useLocale();
  const fb = useFeedback();
  const problem = useProblemMessage();
  const countries = useCountries();
  const [d, setD] = useState(() => supplierDraft(row, countries.data?.[0]?.iso2 ?? "GH"));
  const [errors, setErrors] = useState<SupplierErrors>({});
  const [locating, setLocating] = useState(false);
  const regions = useRegions(d.country);
  const muts = useTableMutations("input_suppliers");
  const set = <K extends keyof SupplierDraft>(k: K, v: SupplierDraft[K]) => setD((x) => ({ ...x, [k]: v }));
  const err = (k: string | undefined) => (k ? <FieldError>{t(k)}</FieldError> : null);
  // Browsers only share location on secure (https) pages.
  const canLocate = typeof window !== "undefined" && window.isSecureContext && "geolocation" in navigator;

  const locate = () => {
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (p) => { setD((x) => ({ ...x, lat: p.coords.latitude.toFixed(6), lng: p.coords.longitude.toFixed(6) })); setLocating(false); },
      () => { fb.error(t("spLocateFailed")); setLocating(false); },
      { enableHighAccuracy: true, timeout: 15_000 },
    );
  };
  const save = () => {
    const e = validateSupplier(d);
    setErrors(e);
    if (Object.keys(e).length) { fb.error(t("frFix")); return; }
    const body = supplierBody(d);
    const done = { onSuccess: () => { fb.success(body.status === "published" ? t("pgSavedLive") : t("pgSavedDraft")); onClose(); }, onError: (x: unknown) => fb.error(problem(x as never)) };
    if (row) muts.update.mutate({ id: String(field(row, "id")), body }, done); else muts.create.mutate(body, done);
  };

  return (
    <Dialog.Root open onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/40" />
        <Dialog.Content className="fixed start-1/2 top-1/2 z-50 flex max-h-[92vh] w-[min(48rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col rounded-2xl border border-border bg-card shadow-xl rtl:translate-x-1/2">
          <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
            <Dialog.Title className="text-lg font-semibold">{row ? t("spEditTitle") : t("spNewTitle")}</Dialog.Title>
            <div className="flex items-center gap-1">
              <Button type="button" variant="ghost" size="sm" onClick={onJson}><Code2 aria-hidden className="size-4" />{t("frAsJson")}</Button>
              <Dialog.Close className="rounded-lg p-1.5 hover:bg-muted" aria-label={t("cancel")}><X className="size-4" /></Dialog.Close>
            </div>
          </div>
          <Dialog.Description className="px-5 pt-3 text-sm text-muted-fg">{t("spIntro")}</Dialog.Description>

          <div className="space-y-6 overflow-y-auto px-5 py-4">
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-1 sm:col-span-3"><Label htmlFor="sp-name">{t("spName")}</Label>
                <Input id="sp-name" value={d.name} onChange={(e) => set("name", e.target.value)} placeholder={t("spNameExample")} aria-invalid={Boolean(errors.name)} />{err(errors.name)}</div>
              <div className="space-y-1"><Label htmlFor="sp-country">{t("country")}</Label>
                <select id="sp-country" className={select} value={d.country} onChange={(e) => setD((x) => ({ ...x, country: e.target.value, regionId: "" }))}>
                  {(countries.data ?? []).map((c) => <option key={c.iso2} value={c.iso2}>{pick(c.name, locale) || c.iso2}</option>)}
                </select></div>
              <div className="space-y-1"><Label htmlFor="sp-region">{t("tiRegion")}</Label>
                <select id="sp-region" className={select} value={d.regionId} onChange={(e) => set("regionId", e.target.value)}>
                  <option value="">{t("spNoRegion")}</option>
                  {(regions.data ?? []).map((r) => <option key={r.id} value={r.id}>{pick(r.name, locale)}</option>)}
                </select></div>
              <div className="space-y-1"><Label htmlFor="sp-status">{t("pgStatus")}</Label>
                <select id="sp-status" className={select} value={d.status} onChange={(e) => set("status", e.target.value)}>
                  {STATUSES.map((s) => <option key={s} value={s}>{t(`pgStatus_${s}`)}</option>)}
                </select></div>
            </div>

            <fieldset>
              <legend className="mb-2 text-sm font-semibold">{t("spSells")}</legend>
              <ul className="grid gap-x-4 gap-y-1.5 sm:grid-cols-4">
                {CATEGORIES.map((c) => (
                  <li key={c}><label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" className="size-4 accent-[var(--brand)]" checked={d.categories.includes(c)}
                      onChange={(e) => set("categories", e.target.checked ? [...d.categories, c] : d.categories.filter((x) => x !== c))} />{t(`spCat_${c}`)}
                  </label></li>
                ))}
              </ul>
              {err(errors.categories)}
            </fieldset>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1"><Label htmlFor="sp-desc">{t("pgDescription")} ({t("pdEnglish")}) {t("pdOptional")}</Label>
                <textarea id="sp-desc" rows={3} className="w-full rounded-xl border border-border bg-background p-3 text-sm" value={d.descEn} onChange={(e) => set("descEn", e.target.value)} /></div>
              <div className="space-y-1"><Label htmlFor="sp-desc-fr">{t("pgDescription")} ({t("pdFrench")}) {t("pdOptional")}</Label>
                <textarea id="sp-desc-fr" rows={3} className="w-full rounded-xl border border-border bg-background p-3 text-sm" value={d.descFr} onChange={(e) => set("descFr", e.target.value)} /></div>
            </div>

            <fieldset className="space-y-2">
              <legend className="mb-1 text-sm font-semibold">{t("spLocation")}</legend>
              <p className="text-xs text-muted-fg">{t("spLocationHint")}</p>
              <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
                <div className="space-y-1"><Label htmlFor="sp-lat">{t("spLat")}</Label>
                  <Input id="sp-lat" inputMode="decimal" value={d.lat} onChange={(e) => set("lat", e.target.value)} placeholder="7.5833" aria-invalid={Boolean(errors.location)} /></div>
                <div className="space-y-1"><Label htmlFor="sp-lng">{t("spLng")}</Label>
                  <Input id="sp-lng" inputMode="decimal" value={d.lng} onChange={(e) => set("lng", e.target.value)} placeholder="-1.9333" aria-invalid={Boolean(errors.location)} /></div>
                {canLocate ? (
                  <Button type="button" variant="outline" onClick={locate} disabled={locating}><LocateFixed aria-hidden className="size-4" />{locating ? t("spLocating") : t("spUseLocation")}</Button>
                ) : null}
              </div>
              {err(errors.location)}
            </fieldset>

            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-1"><Label htmlFor="sp-phone">{t("spPhone")}</Label>
                <Input id="sp-phone" type="tel" value={d.phone} onChange={(e) => set("phone", e.target.value)} placeholder="+233 24 123 4567" aria-invalid={Boolean(errors.phone)} />{err(errors.phone)}</div>
              <div className="space-y-1"><Label htmlFor="sp-wa">{t("spWhatsapp")}</Label>
                <Input id="sp-wa" type="tel" value={d.whatsapp} onChange={(e) => set("whatsapp", e.target.value)} placeholder="+233 24 123 4567" aria-invalid={Boolean(errors.whatsapp)} />{err(errors.whatsapp)}</div>
              <div className="space-y-1"><Label htmlFor="sp-web">{t("spWebsite")}</Label>
                <Input id="sp-web" type="url" inputMode="url" value={d.website} onChange={(e) => set("website", e.target.value)} placeholder="https://" aria-invalid={Boolean(errors.website)} />{err(errors.website)}</div>
            </div>

            <label className="flex items-start gap-3 rounded-xl border border-border p-3 text-sm">
              <input type="checkbox" className="mt-0.5 size-4 accent-[var(--brand)]" checked={d.verified} onChange={(e) => set("verified", e.target.checked)} />
              <span><span className="font-medium">{t("spVerified")}</span><span className="block text-xs text-muted-fg">{t("spVerifiedHint")}</span></span>
            </label>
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
