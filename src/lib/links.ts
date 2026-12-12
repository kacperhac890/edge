/**
 * URLs of the app's pages. Days, runs and filters live in the path (not in
 * `?query`), so every view can also be generated ahead as a static page
 * (GitHub Pages snapshot, see `STATIC_SITE`).
 */

/** Set when the app is built as a static snapshot: no server, no actions, data as of the build. */
export const STATIC_SITE = process.env.NEXT_PUBLIC_EDGE_STATIC === "1";

/** Days back (before today) a static snapshot carries day, run and event pages for. */
export const STATIC_WINDOW_BACK = 1;

/** When the GitHub Actions workflow refreshes the snapshot (.github/workflows/pages.yml, times in Warsaw). */
export const STATIC_REFRESH = "ok. 7:30, 12:30 i 17:30";

/** What starts an analysis, for empty states. */
export const HOW_TO_ANALYSE = STATIC_SITE
  ? `Analiza uruchamia się automatycznie codziennie ${STATIC_REFRESH} albo przyciskiem „Analizuj” (GitHub Actions).` : "Kliknij „Analizuj”, aby pobrać terminarz i kursy oraz przeanalizować wydarzenia.";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const isDay = (s: string | undefined): s is string => Boolean(s && DAY.test(s));

/** Event ids look like `betclic:football:123`; `:` is swapped for `~`, which is safe in a URL and a file name. */
export const eventSlug = (id: string) => id.replaceAll(":", "~");
export const eventIdFromSlug = (slug: string) => decodeURIComponent(slug).replaceAll("~", ":");
export const eventHref = (id: string) => `/events/${eventSlug(id)}`;
/**
 * Whether an event has its own page. A static snapshot carries pages only for
 * events that passed the price prefilter (the ones with something to show).
 */
export const eventLinked = (analysis: { stage: string } | null | undefined) => !STATIC_SITE || (analysis != null && analysis.stage !== "prefilter");

export const couponsHref = (date: string, today: string) => (date === today ? "/coupons" : `/coupons/${date}`);
export const eventsDayHref = (date: string, today: string) => (date === today ? "/events" : `/events/day/${date}`);
export const runHref = (id: number) => `/analysis/run/${id}`;
export const historyHref = (view: "coupons" | "runs") => (view === "runs" ? "/history/runs" : "/history");

export const TAX_SEGMENT = { netto: true, brutto: false } as const;
export function performanceHref(tax: boolean, sport: string) {
  return tax && sport === "all" ? "/performance" : `/performance/${tax ? "netto" : "brutto"}/${sport}`;
}

/** The day a dated page shows, read from its path (`/coupons/2026-12-12`, `/events/day/2026-12-12`). */
export function dayOnScreen(pathname: string): { base: "/coupons" | "/events"; date: string | null } | null {
  const p = pathname.replace(/\/$/, "");
  if (p === "/coupons" || p === "/events") return { base: p, date: null };
  const m = /^\/coupons\/(\d{4}-\d{2}-\d{2})$/.exec(p) ?? /^\/events\/day\/(\d{4}-\d{2}-\d{2})$/.exec(p);
  return m ? { base: p.startsWith("/coupons") ? "/coupons" : "/events", date: m[1] } : null;
}
