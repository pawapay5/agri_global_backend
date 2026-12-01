"use client";
import { LineChart, Lock } from "lucide-react";
import { useSyncExternalStore, type ReactNode } from "react";
import { buttonVariants } from "@/components/ui/primitives";
import { Link } from "@/i18n/navigation";
import { isStaffRole } from "@/lib/auth/roles";
import { cn } from "@/lib/utils";

/**
 * Public pages are prerendered once for everybody, so the server can't know who's looking. These small islands read
 * the readable `ap_in` hint cookie (the role, set alongside the httpOnly session cookies) after hydration. The server
 * render and first paint show the signed-out version, then it switches; no request is made.
 */
const HINT = "ap_in";
const noSubscribe = () => () => undefined;

/** The signed-in user's role from the hint cookie, or null (exported for tests). */
export function readHint(cookie: string): string | null {
  const m = cookie.match(new RegExp(`(?:^|;\\s*)${HINT}=([^;]*)`));
  if (!m?.[1]) return null;
  try { return decodeURIComponent(m[1]); } catch { return null; }
}

export function useSignedInRole(): string | null {
  return useSyncExternalStore(noSubscribe, () => readHint(document.cookie), () => null);
}

/** Header button: "Sign in", or "Dashboard" (staff: the admin console) once signed in. */
export function AccountButton({ signInLabel, dashboardLabel, className }: { signInLabel: string; dashboardLabel: string; className?: string }) {
  const role = useSignedInRole();
  return role
    ? <Link href={isStaffRole(role) ? "/admin" : "/app"} prefetch={false} className={className}>{dashboardLabel}</Link>
    : <Link href="/login" prefetch={false} className={className}>{signInLabel}</Link>;
}

/** A link whose target and label depend on whether the visitor is signed in (e.g. "Sign in to order" / "Place order"). */
export function SignedInLink({ signedIn, signedOut, className, icon }: { signedIn: { href: string; label: string }; signedOut: { href: string; label: string }; className?: string; icon?: ReactNode }) {
  const l = useSignedInRole() ? signedIn : signedOut;
  return <Link href={l.href} prefetch={false} className={className}>{icon}{l.label}</Link>;
}

/** Forecast panel on a public price page: a sign-in prompt, or a link straight to the crop's forecast. */
export function ForecastPrompt({ commodityId, locale, lockedText, signInLabel, openText, openLabel }: {
  commodityId: string; locale: string; lockedText: string; signInLabel: string; openText: string; openLabel: string;
}) {
  const role = useSignedInRole();
  const forecast = `/app/forecast/${commodityId}`;
  if (role) {
    return (
      <>
        <LineChart aria-hidden className="size-6 text-forecast" />
        <p className="text-sm">{openText}</p>
        <Link href={forecast} className={cn(buttonVariants({ size: "sm" }))}>{openLabel}</Link>
      </>
    );
  }
  return (
    <>
      <Lock aria-hidden className="size-6 text-forecast" />
      <p className="text-sm">{lockedText}</p>
      <Link href={`/login?next=${encodeURIComponent(`/${locale}${forecast}`)}`} className={cn(buttonVariants({ size: "sm" }))}>{signInLabel}</Link>
    </>
  );
}
