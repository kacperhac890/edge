import { DateNav } from "@/components/date-nav";
import { EventsTable } from "@/components/events/events-table";
import { DemoNotice, EmptyState, PageHeader } from "@/components/ui";
import { ANALYSIS_DAYS_AHEAD, formatTime, warsawDate } from "@/lib/time";
import { eventsDayHref, HOW_TO_ANALYSE } from "@/lib/links";
import { appMode } from "@/server/env";
import { slate } from "@/server/queries";

export async function EventsView({ date, minDate }: { date: string; minDate?: string }) {
  const today = warsawDate();
  const { run, rows } = await slate(date);
  return (
    <div className="space-y-6">
      <PageHeader
        title="Wydarzenia"
        sub={run ? `${rows.length} wydarzeń · analiza z ${formatTime(run.asOf)} · ${run.mode}` : `${rows.length} wydarzeń · brak analizy dla tego dnia`}
        actions={<DateNav date={date} href={(d) => eventsDayHref(d, today)} maxFuture={ANALYSIS_DAYS_AHEAD} minDate={minDate} />}
      />
      {appMode() === "DEMO" ? <DemoNotice compact /> : null}
      {rows.length ? (
        <EventsTable rows={rows} now={new Date().getTime()} />
      ) : (
        <EmptyState title="Brak wydarzeń dla tego dnia">Terminarz pobierany jest podczas analizy. {HOW_TO_ANALYSE} Możesz też wybrać inny dzień.</EmptyState>
      )}
    </div>
  );
}
