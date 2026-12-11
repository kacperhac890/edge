import type { Metadata } from "next";
import { DateNav, parseDate } from "@/components/date-nav";
import { EventsTable } from "@/components/events/events-table";
import { DemoNotice, EmptyState, PageHeader } from "@/components/ui";
import { ANALYSIS_DAYS_AHEAD, formatTime } from "@/lib/time";
import { appMode } from "@/server/env";
import { slate } from "@/server/queries";

export const metadata: Metadata = { title: "Wydarzenia" };

export default async function EventsPage({ searchParams }: PageProps<"/events">) {
  const date = parseDate((await searchParams).date);
  const { run, rows } = await slate(date);
  return (
    <div className="space-y-6">
      <PageHeader
        title="Wydarzenia"
        sub={run ? `${rows.length} wydarzeń · analiza z ${formatTime(run.asOf)} · ${run.mode}` : `${rows.length} wydarzeń · brak analizy dla tego dnia`}
        actions={<DateNav date={date} base="/events" maxFuture={ANALYSIS_DAYS_AHEAD} />}
      />
      {appMode() === "DEMO" ? <DemoNotice compact /> : null}
      {rows.length ? (
        <EventsTable rows={rows} now={new Date().getTime()} />
      ) : (
        <EmptyState title="Brak wydarzeń dla tego dnia">Terminarz pobierany jest podczas analizy. Uruchom „Analizuj dzisiaj” lub wybierz inny dzień.</EmptyState>
      )}
    </div>
  );
}
