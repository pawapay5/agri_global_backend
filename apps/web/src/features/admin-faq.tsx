"use client";
import { Code2, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Dialog } from "radix-ui";
import { useState } from "react";
import { useFeedback, useProblemMessage } from "@/components/feedback/feedback";
import { Button, FieldError, Input, Label } from "@/components/ui/primitives";
import { field, useAdminTable, useCountries, useTableMutations, type Row } from "@/lib/api/admin";
import { pick } from "@/lib/utils";

type L = Record<string, string>;
export interface FaqDraft {
  country: string; category: string; questionEn: string; questionFr: string; answerEn: string; answerFr: string;
  sortOrder: string; published: boolean; base: { question?: L; answer?: L };
}
export type FaqErrors = Partial<Record<"category" | "questionEn" | "answerEn" | "sortOrder", string>>;

const loc = (base: L | undefined, en: string, fr: string): L => {
  const out: L = { ...(base ?? {}) };
  if (en.trim()) out.en = en.trim(); else delete out.en;
  if (fr.trim()) out.fr = fr.trim(); else delete out.fr;
  return out;
};

export function faqDraft(row: Row | null, country: string): FaqDraft {
  const q = field<L>(row, "question") ?? {}, a = field<L>(row, "answer") ?? {};
  return {
    country: row ? (field<string | null>(row, "countryIso2") ?? "") : country, category: field<string>(row, "category") ?? "",
    questionEn: q.en ?? "", questionFr: q.fr ?? "", answerEn: a.en ?? "", answerFr: a.fr ?? "",
    sortOrder: String(field<number>(row, "sortOrder") ?? 0), published: row ? Boolean(field<boolean>(row, "published")) : true,
    base: row ? { question: q, answer: a } : {},
  };
}

export function validateFaq(d: FaqDraft): FaqErrors {
  const e: FaqErrors = {};
  if (d.category.trim().length < 2) e.category = "fqCategoryRequired";
  if (d.questionEn.trim().length < 5) e.questionEn = "fqQuestionRequired";
  if (d.answerEn.trim().length < 5) e.answerEn = "fqAnswerRequired";
  if (!/^-?\d{1,4}$/.test(d.sortOrder.trim())) e.sortOrder = "fqOrderBad";
  return e;
}

export function faqBody(d: FaqDraft): Row {
  return {
    country_iso2: d.country || null, category: d.category.trim().toLowerCase(),
    question: loc(d.base.question, d.questionEn, d.questionFr), answer: loc(d.base.answer, d.answerEn, d.answerFr),
    sort_order: Number(d.sortOrder.trim()), published: d.published,
  };
}

const select = "h-10 w-full rounded-xl border border-border bg-background px-3 text-sm";
const area = "w-full rounded-xl border border-border bg-background p-3 text-sm";

/** Admin → Catalogue → faqs: questions and answers on the public Help page (grouped by category, in sort order). */
export function FaqForm({ row, onClose, onJson }: { row: Row | null; onClose: () => void; onJson: () => void }) {
  const t = useTranslations("adm");
  const locale = useLocale();
  const fb = useFeedback();
  const problem = useProblemMessage();
  const countries = useCountries();
  const [d, setD] = useState(() => faqDraft(row, countries.data?.[0]?.iso2 ?? "GH"));
  const [errors, setErrors] = useState<FaqErrors>({});
  const existing = (useAdminTable("faqs", "").data?.pages.flatMap((p) => p.data) ?? []) as Row[];
  const categories = [...new Set(existing.map((r) => String(field(r, "category") ?? "")).filter(Boolean))].sort();
  const muts = useTableMutations("faqs");
  const set = <K extends keyof FaqDraft>(k: K, v: FaqDraft[K]) => setD((x) => ({ ...x, [k]: v }));
  const err = (k: string | undefined) => (k ? <FieldError>{t(k)}</FieldError> : null);

  const save = () => {
    const e = validateFaq(d);
    setErrors(e);
    if (Object.keys(e).length) { fb.error(t("frFix")); return; }
    const done = { onSuccess: () => { fb.success(d.published ? t("fqSavedLive") : t("fqSavedHidden")); onClose(); }, onError: (x: unknown) => fb.error(problem(x as never)) };
    if (row) muts.update.mutate({ id: String(field(row, "id")), body: faqBody(d) }, done); else muts.create.mutate(faqBody(d), done);
  };

  return (
    <Dialog.Root open onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/40" />
        <Dialog.Content className="fixed start-1/2 top-1/2 z-50 flex max-h-[92vh] w-[min(48rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col rounded-2xl border border-border bg-card shadow-xl rtl:translate-x-1/2">
          <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
            <Dialog.Title className="text-lg font-semibold">{row ? t("fqEditTitle") : t("fqNewTitle")}</Dialog.Title>
            <div className="flex items-center gap-1">
              <Button type="button" variant="ghost" size="sm" onClick={onJson}><Code2 aria-hidden className="size-4" />{t("frAsJson")}</Button>
              <Dialog.Close className="rounded-lg p-1.5 hover:bg-muted" aria-label={t("cancel")}><X className="size-4" /></Dialog.Close>
            </div>
          </div>
          <Dialog.Description className="px-5 pt-3 text-sm text-muted-fg">{t("fqIntro")}</Dialog.Description>

          <div className="space-y-5 overflow-y-auto px-5 py-4">
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-1"><Label htmlFor="fq-country">{t("country")}</Label>
                <select id="fq-country" className={select} value={d.country} onChange={(e) => set("country", e.target.value)}>
                  <option value="">{t("pdAllCountries")}</option>
                  {(countries.data ?? []).map((c) => <option key={c.iso2} value={c.iso2}>{pick(c.name, locale) || c.iso2}</option>)}
                </select></div>
              <div className="space-y-1"><Label htmlFor="fq-category">{t("fqCategory")}</Label>
                <Input id="fq-category" list="fq-categories" value={d.category} onChange={(e) => set("category", e.target.value)} placeholder={t("fqCategoryExample")} aria-invalid={Boolean(errors.category)} />
                <datalist id="fq-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>{err(errors.category)}</div>
              <div className="space-y-1"><Label htmlFor="fq-order">{t("fqOrder")}</Label>
                <Input id="fq-order" inputMode="numeric" value={d.sortOrder} onChange={(e) => set("sortOrder", e.target.value)} aria-invalid={Boolean(errors.sortOrder)} />{err(errors.sortOrder)}</div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1"><Label htmlFor="fq-q">{t("fqQuestion")} ({t("pdEnglish")})</Label>
                <Input id="fq-q" value={d.questionEn} onChange={(e) => set("questionEn", e.target.value)} placeholder={t("fqQuestionExample")} aria-invalid={Boolean(errors.questionEn)} />{err(errors.questionEn)}</div>
              <div className="space-y-1"><Label htmlFor="fq-q-fr">{t("fqQuestion")} ({t("pdFrench")}) {t("pdOptional")}</Label>
                <Input id="fq-q-fr" value={d.questionFr} onChange={(e) => set("questionFr", e.target.value)} /></div>
              <div className="space-y-1"><Label htmlFor="fq-a">{t("fqAnswer")} ({t("pdEnglish")})</Label>
                <textarea id="fq-a" rows={6} className={area} value={d.answerEn} onChange={(e) => set("answerEn", e.target.value)} aria-invalid={Boolean(errors.answerEn)} />{err(errors.answerEn)}</div>
              <div className="space-y-1"><Label htmlFor="fq-a-fr">{t("fqAnswer")} ({t("pdFrench")}) {t("pdOptional")}</Label>
                <textarea id="fq-a-fr" rows={6} className={area} value={d.answerFr} onChange={(e) => set("answerFr", e.target.value)} /></div>
            </div>
            <p className="text-xs text-muted-fg">{t("fqAnswerHint")}</p>

            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="size-4 accent-[var(--brand)]" checked={d.published} onChange={(e) => set("published", e.target.checked)} />{t("fqPublished")}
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
