import { Suspense } from "react";
import { Skeleton } from "@/components/ui/primitives";
import { BusinessVerification } from "@/features/trade";

export default function Page() {
  return <Suspense fallback={<Skeleton className="h-96" />}><BusinessVerification /></Suspense>;
}
