"use client";
import { zodResolver } from "@hookform/resolvers/zod";
import { useLocale, useTranslations } from "next-intl";
import { useMemo } from "react";
import { useForm, useWatch } from "react-hook-form";
import { z } from "@/lib/zod";
import { useFeedback, useProblemMessage } from "@/components/feedback/feedback";
import { SocialSignIn } from "@/components/auth/social";
import { Button, FieldError, Input, Label } from "@/components/ui/primitives";
import { Link, useRouter } from "@/i18n/navigation";
import { bff } from "@/lib/auth/client";
import { sortedCountries } from "@/lib/world-countries";

export const marketFor = (residence: string, markets: string[]) => (markets.includes(residence) ? residence : markets[0] ?? "GH");

export const SIGNUP_ROLES = ["farmer", "trader", "consumer", "researcher", "student", "policymaker"] as const;

const schema = z.object({
  role: z.enum(SIGNUP_ROLES, { message: "Choose one" }),
  fullName: z.string().trim().min(1).max(120),
  email: z.email().max(254),
  password: z.string().min(10, "At least 10 characters").max(128),
  country: z.string().regex(/^[A-Z]{2}$/),
  acceptTerms: z.literal(true, { message: "Required" }),
});
type Values = z.infer<typeof schema>;

export function SignupForm({ countries }: { countries: { iso2: string; name: string }[] }) {
  const t = useTranslations("auth");
  const locale = useLocale();
  const router = useRouter();
  const f = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { country: countries[0]?.iso2 ?? "GH" } as Partial<Values> });
  const countryValue = useWatch({ control: f.control, name: "country" });
  const world = useMemo(() => sortedCountries(locale), [locale]);
  const feedback = useFeedback();
  const problem = useProblemMessage();
  const err = (p: { code: string; detail?: string }) => feedback.error(problem(p));

  const onSubmit = f.handleSubmit(async (v) => {
    const market = marketFor(v.country, countries.map((c) => c.iso2));
    const r = await bff("register", { ...v, country: market, residenceCountry: v.country, locale });
    if (!r.ok) return err(r.problem);
    router.replace({ pathname: "/verify", query: { email: v.email } });
  });

  return (
    <div className="space-y-6">
      <div><h1 className="text-2xl font-bold">{t("signupTitle")}</h1><p className="mt-1 text-sm text-muted-fg">{t("signupSubtitle")}</p></div>
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{t("roleQuestion")}</legend>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {SIGNUP_ROLES.map((r) => (
              <label key={r} className="flex cursor-pointer items-center gap-2 rounded-xl border border-border px-3 py-2.5 text-sm has-[:checked]:border-brand has-[:checked]:bg-brand/5 has-[:checked]:font-semibold has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring">
                <input type="radio" value={r} className="accent-[var(--brand)]" {...f.register("role")} />{t(`signupRole_${r}`)}
              </label>
            ))}
          </div>
          <p className="text-xs text-muted-fg">{t("roleHint")}</p>
          <FieldError>{f.formState.errors.role ? t("roleRequired") : null}</FieldError>
        </fieldset>
        <div className="space-y-1.5"><Label htmlFor="fullName">{t("fullName")}</Label><Input id="fullName" autoComplete="name" {...f.register("fullName")} /><FieldError>{f.formState.errors.fullName?.message}</FieldError></div>
        <div className="space-y-1.5"><Label htmlFor="email">{t("email")}</Label><Input id="email" type="email" autoComplete="email" {...f.register("email")} /><FieldError>{f.formState.errors.email?.message}</FieldError></div>
        <div className="space-y-1.5"><Label htmlFor="password">{t("password")}</Label><Input id="password" type="password" autoComplete="new-password" {...f.register("password")} /><FieldError>{f.formState.errors.password?.message}</FieldError></div>
        <div className="space-y-1.5">
          <Label htmlFor="country">{t("residence")}</Label>
          <select id="country" className="h-11 w-full rounded-xl border border-border bg-background px-3 text-sm" {...f.register("country")}>
            {world.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
          </select>
          {countryValue && !countries.some((c) => c.iso2 === countryValue) ? <p className="text-xs text-muted-fg">{t("overseasHint", { market: countries[0]?.name ?? "Ghana" })}</p> : null}
        </div>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1 accent-[var(--brand)]" {...f.register("acceptTerms")} />{t("terms")}</label>
        <FieldError>{f.formState.errors.acceptTerms?.message}</FieldError>
        <Button type="submit" className="w-full" disabled={f.formState.isSubmitting}>{t("signup")}</Button>
      </form>
      <p className="text-center text-xs uppercase tracking-wide text-muted-fg">{t("or")}</p>
      <SocialSignIn country={marketFor(countryValue ?? "GH", countries.map((c) => c.iso2))} onResult={(_s, isNewUser) => window.location.assign(`/${locale}/app${isNewUser ? "/onboarding" : ""}`)} onError={err} />
      <p className="text-center text-sm">{t("haveAccount")} <Link href="/login" className="font-semibold text-brand hover:underline">{t("login")}</Link></p>
    </div>
  );
}
