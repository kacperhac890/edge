import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { EventsView } from "@/components/views/events-view";
import { isDay, STATIC_SITE } from "@/lib/links";
import { formatDateShort } from "@/lib/time";
import { staticEventDays } from "@/server/static-pages";

export async function generateStaticParams() {
  return STATIC_SITE ? staticEventDays().map((date) => ({ date })) : [];
}

export async function generateMetadata({ params }: PageProps<"/events/day/[date]">): Promise<Metadata> {
  const { date } = await params;
  return { title: isDay(date) ? `Wydarzenia · ${formatDateShort(date)}` : "Wydarzenia" };
}

export default async function EventsDayPage({ params }: PageProps<"/events/day/[date]">) {
  const { date } = await params;
  if (!isDay(date)) notFound();
  return <EventsView date={date} minDate={STATIC_SITE ? staticEventDays()[0] : undefined} />;
}
