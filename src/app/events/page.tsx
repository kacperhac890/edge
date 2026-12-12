import type { Metadata } from "next";
import { EventsView } from "@/components/views/events-view";
import { STATIC_SITE } from "@/lib/links";
import { warsawDate } from "@/lib/time";
import { staticEventDays } from "@/server/static-pages";

export const metadata: Metadata = { title: "Wydarzenia" };

export default async function EventsPage() {
  return <EventsView date={warsawDate()} minDate={STATIC_SITE ? staticEventDays()[0] : undefined} />;
}
