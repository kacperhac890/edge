/**
 * Time helpers. The product's day is the Polish betting day (Europe/Warsaw);
 * everything is stored in UTC and rendered in Warsaw time.
 */
export const TZ = "Europe/Warsaw";

/** YYYY-MM-DD of an instant in Warsaw. */
export function warsawDate(d: Date | string = new Date()): string {
  const date = typeof d === "string" ? new Date(d) : d;
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)?.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** Offset of Warsaw from UTC (minutes) at a given instant. */
function offsetMinutes(at: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: TZ,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(at);
  const v = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(v("year"), v("month") - 1, v("day"), v("hour"), v("minute"), v("second"));
  return Math.round((asUtc - at.getTime()) / 60000);
}

/** Converts a Warsaw wall-clock time on a date to a UTC Date. */
export function warsawToUtc(date: string, hhmm: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = hhmm.split(":").map(Number);
  const guess = new Date(Date.UTC(y, m - 1, d, hh, mm));
  const off = offsetMinutes(guess);
  return new Date(guess.getTime() - off * 60000);
}

export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

/**
 * How many days ahead an analysis can be run. Betclic and Flashscore list a
 * week ahead, but bookmakers publish most markets only 1–2 days before.
 */
export const ANALYSIS_DAYS_AHEAD = 2;

/** Days the analysis may target, today first: [today, tomorrow, …]. */
export function analysisDays(today = warsawDate()): string[] {
  return Array.from({ length: ANALYSIS_DAYS_AHEAD + 1 }, (_, i) => addDays(today, i));
}

/** "dzisiaj" / "jutro" / "pojutrze" / "12 gru". */
export function dayWord(date: string, today = warsawDate()): string {
  if (date === today) return "dzisiaj";
  if (date === addDays(today, 1)) return "jutro";
  if (date === addDays(today, 2)) return "pojutrze";
  return formatDateShort(date);
}

export function formatTime(iso: string) {
  return new Intl.DateTimeFormat("pl-PL", { timeZone: TZ, hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
}

export function formatDateLong(date: string) {
  const d = warsawToUtc(date, "12:00");
  return new Intl.DateTimeFormat("pl-PL", { timeZone: TZ, weekday: "long", day: "numeric", month: "long" }).format(d);
}

export function formatDateShort(date: string) {
  const d = warsawToUtc(date, "12:00");
  return new Intl.DateTimeFormat("pl-PL", { timeZone: TZ, day: "numeric", month: "short" }).format(d);
}

export function formatDateTime(iso: string) {
  return new Intl.DateTimeFormat("pl-PL", { timeZone: TZ, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
}

export function relativeMinutes(iso: string, now = new Date()) {
  const diff = Math.round((now.getTime() - new Date(iso).getTime()) / 60000);
  if (Math.abs(diff) < 1) return "przed chwilą";
  if (diff > 0) {
    if (diff < 60) return `${diff} min temu`;
    if (diff < 60 * 24) return `${Math.round(diff / 60)} h temu`;
    return `${Math.round(diff / 1440)} dni temu`;
  }
  const f = -diff;
  if (f < 60) return `za ${f} min`;
  if (f < 60 * 24) return `za ${Math.round(f / 60)} h`;
  return `za ${Math.round(f / 1440)} dni`;
}

/** Decimal hour of the day in Warsaw (e.g. 18.5 for 18:30). */
export function warsawHour(iso: string | Date) {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(iso));
  const h = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
  const m = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  return h + m / 60;
}
