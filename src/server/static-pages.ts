import "server-only";
import { and, asc, eq, gte, inArray, ne } from "drizzle-orm";
import { addDays, ANALYSIS_DAYS_AHEAD, warsawDate } from "@/lib/time";
import { eventSlug, STATIC_SITE, STATIC_WINDOW_BACK } from "@/lib/links";
import { getDb, schema } from "./db";
import { latestRun } from "./queries";

/**
 * Which pages a static snapshot carries (generateStaticParams). With a server
 * every page renders on request, so these return nothing there.
 */

function range(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** Days with an events page: yesterday … the last day that can be analysed. */
export function staticEventDays(today = warsawDate()): string[] {
  return range(addDays(today, -STATIC_WINDOW_BACK), addDays(today, ANALYSIS_DAYS_AHEAD));
}

/** First day with a coupons page: the oldest coupon, so every day in the history opens. */
export async function staticCouponsFrom(today = warsawDate()): Promise<string> {
  const db = await getDb();
  const [first] = await db.select({ d: schema.coupons.slateDate }).from(schema.coupons).orderBy(asc(schema.coupons.slateDate)).limit(1);
  const back = addDays(today, -STATIC_WINDOW_BACK);
  return first && first.d < back ? first.d : back;
}

export async function staticCouponDays(): Promise<string[]> {
  if (!STATIC_SITE) return [];
  const today = warsawDate();
  return range(await staticCouponsFrom(today), addDays(today, ANALYSIS_DAYS_AHEAD));
}

export async function staticRunIds(): Promise<number[]> {
  if (!STATIC_SITE) return [];
  const db = await getDb();
  const rows = await db
    .select({ id: schema.analysisRuns.id })
    .from(schema.analysisRuns)
    .where(and(gte(schema.analysisRuns.slateDate, addDays(warsawDate(), -STATIC_WINDOW_BACK)), ne(schema.analysisRuns.status, "running")));
  // With no analysis on those days the last one still gets its page; an export needs at least one.
  const last = rows.length ? null : await latestRun();
  return last ? [last.id] : rows.map((r) => r.id);
}

/** Analysed events on the days above, every coupon leg, and the slate the analysis page shows. */
export async function staticEventSlugs(): Promise<string[]> {
  if (!STATIC_SITE) return [];
  const db = await getDb();
  const days = staticEventDays();
  const shown = (await latestRun(warsawDate())) ?? (await latestRun());
  const slates = shown && !days.includes(shown.slateDate) ? [...days, shown.slateDate] : days;
  const [onDays, legs] = await Promise.all([
    db
      .selectDistinct({ id: schema.analyses.eventId })
      .from(schema.analyses)
      .innerJoin(schema.analysisRuns, eq(schema.analyses.runId, schema.analysisRuns.id))
      .where(and(inArray(schema.analysisRuns.slateDate, slates), ne(schema.analysisRuns.status, "running"), ne(schema.analyses.stage, "prefilter"))),
    db.select({ id: schema.picks.eventId }).from(schema.picks),
  ]);
  const ids = new Set<string>();
  for (const r of onDays) ids.add(r.id);
  for (const r of legs) ids.add(r.id);
  return [...ids].map(eventSlug);
}

/** Whether an events-day page exists for this date in the snapshot. */
export function eventsDayLinked(date: string): boolean {
  return !STATIC_SITE || staticEventDays().includes(date);
}

