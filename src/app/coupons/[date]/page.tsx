import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CouponsView } from "@/components/views/coupons-view";
import { isDay, STATIC_SITE } from "@/lib/links";
import { formatDateShort } from "@/lib/time";
import { staticCouponDays, staticCouponsFrom } from "@/server/static-pages";

export async function generateStaticParams() {
  return (await staticCouponDays()).map((date) => ({ date }));
}

export async function generateMetadata({ params }: PageProps<"/coupons/[date]">): Promise<Metadata> {
  const { date } = await params;
  return { title: isDay(date) ? `Kupony AKO · ${formatDateShort(date)}` : "Kupony AKO" };
}

export default async function CouponsDayPage({ params }: PageProps<"/coupons/[date]">) {
  const { date } = await params;
  if (!isDay(date)) notFound();
  return <CouponsView date={date} minDate={STATIC_SITE ? await staticCouponsFrom() : undefined} />;
}
