import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PerformanceView } from "@/components/views/performance-view";
import { SPORTS, type Sport } from "@/lib/domain";
import { STATIC_SITE, TAX_SEGMENT } from "@/lib/links";

const TAXES = Object.keys(TAX_SEGMENT) as Array<keyof typeof TAX_SEGMENT>;

export function generateStaticParams() {
  if (!STATIC_SITE) return [];
  return TAXES.flatMap((tax) => ["all", ...SPORTS].map((sport) => ({ tax, sport })));
}

export const metadata: Metadata = { title: "Statystyki skuteczności" };

export default async function PerformanceFilteredPage({ params }: PageProps<"/performance/[tax]/[sport]">) {
  const { tax, sport } = await params;
  if (!(tax in TAX_SEGMENT) || (sport !== "all" && !(SPORTS as readonly string[]).includes(sport))) notFound();
  return <PerformanceView tax={TAX_SEGMENT[tax as keyof typeof TAX_SEGMENT]} sport={sport as Sport | "all"} />;
}
