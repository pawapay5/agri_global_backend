import { Suspense } from "react";
import { Skeleton } from "@/components/ui/primitives";
import { BuyerApprovals } from "@/features/admin-buyers";

export default function Page() {
  return <Suspense fallback={<Skeleton className="h-96" />}><BuyerApprovals /></Suspense>;
}
