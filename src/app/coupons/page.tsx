import type { Metadata } from "next";
import { CouponsView } from "@/components/views/coupons-view";
import { STATIC_SITE } from "@/lib/links";
import { warsawDate } from "@/lib/time";
import { staticCouponsFrom } from "@/server/static-pages";

export const metadata: Metadata = { title: "Kupony AKO" };

export default async function CouponsPage() {
  return <CouponsView date={warsawDate()} minDate={STATIC_SITE ? await staticCouponsFrom() : undefined} />;
}
