import "server-only";
import { eq } from "drizzle-orm";
import type { Sport } from "@/lib/domain";
import { warsawDate } from "@/lib/time";
import { getDb, schema } from "../db";
import { env } from "../env";
import { checkDeadline, DeadlineError } from "../lib/deadline";
import { recordCall, SourceError } from "../lib/http";
import { logger } from "../lib/logger";
import { SPORT_METRICS } from "@/lib/metrics";
import {
  BOX_SCORE_SPORTS,
  dayOffset,
  derivedMetrics,
  FS_SPORT,
  isEmptyBody,
  metricsFromStats,
  parseDayList,
  parseFinalResult,
  parseH2H,
  parseMatchStats,
  parsePeriodScores,
  parseStandings,
  PERIOD_POINT_SPORTS,
  STAT_MAP,
  warsawOffsetHours,
  type FsMatch,
  type FsPastMatch,
  type FsStanding,
} from "./flashscore-proto";
import { parseMarketOdds, type MarketConsensus } from "./flashscore-odds";
import { participantSimilarity } from "./matching";
import type { Absence, EventDossier, FinalResult, H2HMatch, ProviderInfo, RecentMatch, SideDossier } from "./types";

/**
 * Flashscore — statistics, form, H2H, league tables, injuries and line-ups for
 * events whose schedule and odds come from Betclic. Read from the same public
 * feeds flashscore.com itself loads (protocol documented by
 * github.com/omkarcloud/flashscore-scraper). No key; unofficial: the feeds are
 * undocumented and can change, so every parse failure drops data instead of
 * guessing it.
 */

export const FS_SOURCE = "flashscore";
const SITE = "https://www.flashscore.com";
const FEED = "https://global.flashscore.ninja/2/x/feed/";
const GQL = "https://2.ds.lsapp.eu/pq_graphql";
const ODDS = "https://global.ds.lsapp.eu/odds/pq_graphql";
const CONCURRENCY = 8;
const MIN_GAP_MS = 45;
const TIMEOUT_MS = 20_000;
const RECENT_WITH_STATS = 6;

export const flashscoreInfo: ProviderInfo = {
  id: FS_SOURCE,
  name: "Flashscore (nieoficjalne feedy strony)",
  kind: ["stats", "lineups"],
  sports: Object.keys(FS_SPORT) as Sport[],
  configured: env.flashscore,
  demo: false,
  unofficial: true,
  docsUrl: "https://github.com/omkarcloud/flashscore-scraper",
  envVar: "FLASHSCORE_SOURCE",
  pricing: "Bez opłat i bez klucza",
  limits: "Brak publicznych limitów — EDGE: maks. 6 równoległych zapytań, statystyki rozegranych meczów w cache 30 dni",
  notes:
    "Nieoficjalne: te same feedy, z których korzysta flashscore.com. Forma i wyniki, H2H, tabele, statystyki meczowe (xG w czołowych ligach piłkarskich, serwis/return w tenisie, interwencje bramkarzy w hokeju), nieobecni zawodnicy i składy. Pokrycie zależy od ligi — niższe ligi często mają tylko wyniki.",
};

// ───────────────────────────── transport ─────────────────────────────

let sign = "SW9D1eZo";
let lastCall = 0;
let inFlight = 0;
const queue: Array<() => void> = [];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Per-run counters for the sources monitor. */
export const fsCounters = { requests: 0, errors: 0, rateLimited: 0, cacheHits: 0, lastError: null as string | null };
export function resetFsCounters() {
  Object.assign(fsCounters, { requests: 0, errors: 0, rateLimited: 0, cacheHits: 0, lastError: null });
}

async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (inFlight >= CONCURRENCY) await new Promise<void>((r) => queue.push(r));
  inFlight++;
  try {
    checkDeadline();
    const wait = lastCall + MIN_GAP_MS - Date.now();
    lastCall = Math.max(Date.now(), lastCall + MIN_GAP_MS);
    if (wait > 0) await sleep(wait);
    return await fn();
  } finally {
    inFlight--;
    queue.shift()?.();
  }
}

const HEADERS = {
  accept: "*/*",
  "accept-language": "en-GB,en;q=0.9,pl;q=0.8",
  referer: `${SITE}/`,
  origin: SITE,
  "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
};

async function refreshSign() {
  const res = await fetch(`${SITE}/`, { headers: { ...HEADERS, accept: "text/html" }, cache: "no-store" });
  const m = (await res.text()).match(/feed_sign\s*[:=]\s*["']([A-Za-z0-9_-]{4,32})["']/);
  if (m && m[1] !== sign) {
    logger.info("flashscore feed_sign rotated", { from: sign, to: m[1] });
    sign = m[1];
    return true;
  }
  return false;
}

async function cached(key: string): Promise<string | null> {
  const db = await getDb();
  const hit = await db.select().from(schema.apiCache).where(eq(schema.apiCache.key, key)).limit(1);
  if (hit[0] && new Date(hit[0].expiresAt).getTime() > Date.now()) {
    const v = hit[0].value as { text?: unknown };
    if (typeof v?.text === "string") return v.text;
  }
  return null;
}

async function store(key: string, text: string, ttlSec: number) {
  const db = await getDb();
  const expiresAt = new Date(Date.now() + ttlSec * 1000).toISOString();
  await db
    .insert(schema.apiCache)
    .values({ key, value: { text }, expiresAt })
    .onConflictDoUpdate({ target: schema.apiCache.key, set: { value: { text }, expiresAt } });
}

/** GET with cache, polite pacing, retry/backoff, sign refresh on 401 and health bookkeeping. */
async function get(url: string, ttlSec: number, withSign: boolean): Promise<string> {
  const key = `${FS_SOURCE}:${url}`;
  if (ttlSec > 0) {
    const hit = await cached(key);
    if (hit != null) {
      fsCounters.cacheHits++;
      return hit;
    }
  }
  let lastErr: unknown;
  for (let attempt = 0; attempt <= 2; attempt++) {
    try {
      const text = await slot(async () => {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
        const started = Date.now();
        fsCounters.requests++;
        try {
          const res = await fetch(url, { headers: withSign ? { ...HEADERS, "x-fsign": sign } : HEADERS, signal: ctrl.signal, cache: "no-store" });
          if (res.status === 401 && withSign) {
            await recordCall(FS_SOURCE, Date.now() - started, "HTTP 401 (feed_sign)");
            throw new SourceError(FS_SOURCE, "HTTP 401", 401);
          }
          if (res.status === 404) {
            await recordCall(FS_SOURCE, Date.now() - started, null);
            return "";
          }
          if (!res.ok) {
            await recordCall(FS_SOURCE, Date.now() - started, `HTTP ${res.status}`);
            throw new SourceError(FS_SOURCE, `HTTP ${res.status}`, res.status);
          }
          const body = await res.text();
          if (/^\s*<!doctype html|^\s*<html/i.test(body)) {
            await recordCall(FS_SOURCE, Date.now() - started, "HTML zamiast danych (blokada lub zmiana API)");
            throw new SourceError(FS_SOURCE, "HTML zamiast danych", 403);
          }
          await recordCall(FS_SOURCE, Date.now() - started, null);
          return body;
        } finally {
          clearTimeout(timer);
        }
      });
      if (ttlSec > 0) await store(key, text, ttlSec);
      return text;
    } catch (e) {
      if (e instanceof DeadlineError) throw e;
      lastErr = e;
      const status = e instanceof SourceError ? e.status : undefined;
      if (status === 429) fsCounters.rateLimited++;
      if (status === 401 && attempt === 0 && (await refreshSign().catch(() => false))) continue;
      if (status && status < 500 && status !== 429 && status !== 403) break;
      if (attempt < 2) await sleep(2 ** attempt * 700 + Math.random() * 300);
    }
  }
  fsCounters.errors++;
  const msg = lastErr instanceof Error ? (lastErr.name === "AbortError" ? "Przekroczono czas odpowiedzi" : lastErr.message) : String(lastErr);
  fsCounters.lastError = msg;
  throw lastErr instanceof SourceError ? lastErr : new SourceError(FS_SOURCE, msg);
}

const feed = (name: string, ttlSec: number) => get(`${FEED}${name}`, ttlSec, true).then((t) => (isEmptyBody(t) ? "" : t));

async function gql<T>(hash: string, eventId: string, ttlSec: number): Promise<T | null> {
  const text = await get(`${GQL}?_hash=${hash}&eventId=${encodeURIComponent(eventId)}&projectId=2`, ttlSec, false);
  try {
    return (JSON.parse(text) as { data?: T }).data ?? null;
  } catch {
    return null;
  }
}

// ───────────────────────────── listing (for matching) ─────────────────────────────

export interface FsCandidate {
  home: string;
  away: string;
  startTime: string;
  competition: string;
  country: string | null;
  individual: boolean;
  match: FsMatch;
}

const INDIVIDUAL: Sport[] = ["tennis", "table_tennis", "badminton"];

/** Every match Flashscore lists for one sport on one Warsaw day (today ±7). */
export async function listFlashscoreDay(sport: Sport, date: string, asOf: Date): Promise<FsCandidate[]> {
  const sid = FS_SPORT[sport];
  if (!sid) return [];
  const off = dayOffset(date, warsawDate(asOf));
  if (off < -7 || off > 7) return [];
  const tz = warsawOffsetHours(date);
  const text = await feed(`f_${sid}_${off}_${tz}_en_1`, 600);
  return parseDayList(text)
    .filter((m) => warsawDate(m.startTime) === date)
    .map((m) => ({
      home: m.home.name,
      away: m.away.name,
      startTime: m.startTime,
      competition: m.competition.display,
      country: m.competition.country,
      individual: INDIVIDUAL.includes(sport),
      match: m,
    }));
}

// ───────────────────────────── dossier ─────────────────────────────

/** Per sport: which result column feeds which EDGE metric pair. */
const RESULT_KEYS: Partial<Record<Sport, { for: string; against: string } | "sets">> = {
  football: { for: "goals_for", against: "goals_against" },
  hockey: { for: "goals_for", against: "goals_against" },
  handball: { for: "goals_for", against: "goals_against" },
  basketball: { for: "points_for", against: "points_against" },
  rugby: { for: "points_for", against: "points_against" },
  baseball: { for: "runs_for", against: "runs_against" },
  volleyball: "sets",
  tennis: "sets",
  table_tennis: "sets",
  badminton: "sets",
};

function resultMetrics(sport: Sport, scored: number, conceded: number): Record<string, number> {
  const k = RESULT_KEYS[sport];
  if (!k) return {};
  if (k === "sets") return scored + conceded > 0 ? { sets_won_pct: scored / (scored + conceded) } : {};
  return { [k.for]: scored, [k.against]: conceded };
}

interface Table {
  rows: FsStanding[];
  byId: Map<string, FsStanding>;
}

function strengthOf(table: Table | null, teamId: string | null, name: string): number | null {
  if (!table || table.rows.length < 4) return null;
  const row = (teamId && table.byId.get(teamId)) || table.rows.find((r) => participantSimilarity(r.team, name) >= 0.9);
  if (!row?.rank) return null;
  const n = table.rows.length;
  return 1 - (row.rank - 1) / (n - 1);
}

async function matchStats(id: string): Promise<ReturnType<typeof parseMatchStats>> {
  // A finished match's statistics never change: cache for 30 days.
  return parseMatchStats(await feed(`df_st_1_${id}`, 30 * 86400).catch(() => ""));
}

async function periodScores(id: string): Promise<Array<[number, number]>> {
  return parsePeriodScores(await feed(`df_sur_1_${id}`, 30 * 86400).catch(() => ""));
}

/** Display metrics (not model inputs) the provider has no season figure for: mean of the recent matches. */
function recentAverages(sport: Sport, recent: RecentMatch[], metrics: Record<string, number>) {
  for (const def of SPORT_METRICS[sport]) {
    if (def.model || metrics[def.key] != null) continue;
    const vals = recent.map((r) => r.metrics?.[def.key]).filter((v): v is number => v != null && Number.isFinite(v));
    if (vals.length >= 3) metrics[def.key] = vals.reduce((a, b) => a + b, 0) / vals.length;
  }
}

async function sideDossier(
  sport: Sport,
  teamId: string | null,
  teamName: string,
  recent: FsPastMatch[],
  table: Table | null,
  start: string,
  withStats: boolean,
  withPeriods: boolean,
): Promise<SideDossier> {
  const isTeam = (m: FsPastMatch, side: "home" | "away") =>
    teamId ? (side === "home" ? m.homeId === teamId : m.awayId === teamId) : participantSimilarity(side === "home" ? m.homeName : m.awayName, teamName) >= 0.9;
  const rows = recent
    .filter((m) => new Date(m.date) < new Date(start))
    .slice(0, 10)
    .map((m) => ({ m, home: isTeam(m, "home") }));
  const head = rows.slice(0, RECENT_WITH_STATS);
  const [statsFor, periodsFor] = await Promise.all([
    withStats ? Promise.all(head.map((r) => matchStats(r.m.id))) : Promise.resolve([]),
    withPeriods ? Promise.all(head.map((r) => periodScores(r.m.id))) : Promise.resolve([]),
  ]);
  const out: RecentMatch[] = rows.map(({ m, home }, i) => {
    const scored = home ? m.homeScore : m.awayScore;
    const conceded = home ? m.awayScore : m.homeScore;
    const opp = home ? { id: m.awayId, name: m.awayName } : { id: m.homeId, name: m.homeName };
    return {
      date: m.date,
      opponent: opp.name,
      opponentId: opp.id ?? undefined,
      opponentStrength: strengthOf(table, opp.id, opp.name),
      home,
      scored,
      conceded,
      metrics: {
        ...resultMetrics(sport, scored, conceded),
        ...(statsFor[i] ? metricsFromStats(sport, statsFor[i], home) : {}),
        ...(statsFor[i] || periodsFor[i] ? derivedMetrics(sport, statsFor[i] ?? [], periodsFor[i] ?? [], home, scored, conceded) : {}),
      },
    };
  });

  const row = table ? (teamId && table.byId.get(teamId)) || table.rows.find((r) => participantSimilarity(r.team, teamName) >= 0.9) : undefined;
  const metrics: Record<string, number> = {};
  const k = RESULT_KEYS[sport];
  if (row && row.played > 0 && row.scored != null && row.conceded != null && k) {
    Object.assign(metrics, k === "sets" ? (row.scored + row.conceded > 0 ? { sets_won_pct: row.scored / (row.scored + row.conceded) } : {}) : { [k.for]: row.scored / row.played, [k.against]: row.conceded / row.played });
  }
  recentAverages(sport, out, metrics);
  const last = out[0] ? new Date(out[0].date).getTime() : null;
  const startMs = new Date(start).getTime();
  return {
    recent: out,
    metrics,
    sample: row?.played ?? out.length,
    rating: null,
    absences: null,
    restDays: last != null ? Math.max(0, Math.round((startMs - last) / 864e5)) : null,
    matchesLast14d: out.length ? out.filter((r) => startMs - new Date(r.date).getTime() <= 14 * 864e5).length : null,
    standing: row && row.rank ? { position: row.rank, of: table!.rows.length, points: row.points ?? 0, played: row.played } : null,
  };
}

interface Dmpe2 {
  findEventById?: {
    eventParticipants?: Array<{
      type?: { side?: string };
      lineup?: {
        playerImportance?: { total?: number; importances?: Array<{ id: string; importance: number }> };
        missingPlayers?: Array<{ reason?: string; player?: { participantId?: string; listName?: string; name?: string } }>;
        unsureMissingPlayers?: Array<{ reason?: string; player?: { participantId?: string; listName?: string; name?: string } }>;
      };
    }>;
  };
}
interface Dlie2 {
  findEventById?: { eventParticipants?: Array<{ lineup?: { players?: unknown[]; groups?: Array<{ name?: string }> } }> };
}

function reasonOf(r: string | undefined): Absence["reason"] {
  const t = (r ?? "").toLowerCase();
  if (/card|suspen|red|yellow/.test(t)) return "suspension";
  if (/ill|virus|flu|sick/.test(t)) return "illness";
  if (/injur|knock|strain|fracture|knee|ankle|hamstring|muscle|thigh|calf|groin|back|shoulder|foot|hip|achilles|ligament|concussion/.test(t)) return "injury";
  return "other";
}

/** Flashscore's player importance ring (n of total) → share of team output, capped. */
function importanceShare(imp: number | undefined, total: number | undefined) {
  if (!imp || !total) return 0.04;
  return Math.min(0.15, (imp / total) * 0.15);
}

async function absences(id: string): Promise<{ home: Absence[] | null; away: Absence[] | null }> {
  const d = await gql<Dmpe2>("dmpe2", id, 1800).catch(() => null);
  const parts = d?.findEventById?.eventParticipants ?? [];
  const side = (s: "HOME" | "AWAY"): Absence[] | null => {
    const p = parts.find((x) => x.type?.side === s);
    const l = p?.lineup;
    if (!l) return null;
    const imp = new Map((l.playerImportance?.importances ?? []).map((i) => [i.id, i.importance]));
    const total = l.playerImportance?.total;
    const map = (m: NonNullable<typeof l.missingPlayers>[number], unsure: boolean): Absence => ({
      player: m.player?.listName || m.player?.name || "?",
      role: "",
      importance: importanceShare(imp.get(m.player?.participantId ?? ""), total),
      reason: reasonOf(m.reason),
      status: unsure ? "doubtful" : "out",
      confirmed: !unsure,
      source: `flashscore${m.reason ? ` · ${m.reason}` : ""}`,
    });
    return [...(l.missingPlayers ?? []).map((m) => map(m, false)), ...(l.unsureMissingPlayers ?? []).map((m) => map(m, true))];
  };
  const home = side("HOME");
  const away = side("AWAY");
  // Both lists empty = the site published nothing for this match → unknown, not "nobody missing".
  if (home && away && !home.length && !away.length) return { home: null, away: null };
  return { home, away };
}

export async function lineupStatus(id: string, start: string, asOf: Date): Promise<EventDossier["lineups"]> {
  if (new Date(start).getTime() - asOf.getTime() > 100 * 60000) return { status: "unknown", updatedAt: null };
  const d = await gql<Dlie2>("dlie2", id, 600).catch(() => null);
  const ls = (d?.findEventById?.eventParticipants ?? []).map((p) => p.lineup);
  if (!ls.length || ls.some((l) => !l?.players?.length)) return { status: "unknown", updatedAt: null };
  const predicted = ls.some((l) => (l?.groups ?? []).some((g) => /predict|probable|expected/i.test(g.name ?? "")));
  return { status: predicted ? "predicted" : "confirmed", updatedAt: asOf.toISOString() };
}

function contextOf(sport: Sport, m: FsMatch, table: Table | null): EventDossier["context"] {
  const comp = m.competition.display.toLowerCase();
  const surface = /\bclay\b/.test(comp) ? "clay" : /\bgrass\b/.test(comp) ? "grass" : /indoor/.test(comp) ? "indoor" : /\bhard\b/.test(comp) ? "hard" : null;
  const slam = /australian open|french open|roland garros|wimbledon|us open/.test(comp) && /^atp/.test(comp);
  let leagueAvg: number | null = null;
  if (table && table.rows.length >= 4 && RESULT_KEYS[sport] && RESULT_KEYS[sport] !== "sets") {
    const played = table.rows.reduce((a, r) => a + r.played, 0);
    const scored = table.rows.reduce((a, r) => a + (r.scored ?? 0), 0);
    if (played >= 20) leagueAvg = scored / played;
  }
  return {
    neutralVenue: INDIVIDUAL.includes(sport),
    importance: "unknown",
    stage: null,
    surface: sport === "tennis" ? surface : null,
    bestOf: sport === "tennis" ? (slam ? 5 : 3) : sport === "volleyball" ? 5 : null,
    weather: null,
    leagueAvg,
    format: null,
  };
}

function swapDossier(d: EventDossier): EventDossier {
  return {
    ...d,
    home: d.away,
    away: d.home,
    // Past scores stay as played; only the perspective (venue, winner) flips.
    h2h: d.h2h?.map((x) => ({ ...x, sameVenue: !x.sameVenue, winner: x.winner === "home" ? "away" : x.winner === "away" ? "home" : "draw" })) ?? null,
  };
}

/** Full dossier for one Flashscore match, oriented to OUR home/away. */
export async function flashscoreDossier(sport: Sport, m: FsMatch, swapped: boolean, asOf: Date): Promise<EventDossier | null> {
  const [hhText, toText] = await Promise.all([feed(`df_hh_1_${m.id}`, 3 * 3600), feed(`df_to_1_${m.id}_1`, 6 * 3600).catch(() => "")]);
  const hh = parseH2H(hhText);
  const rows = parseStandings(toText);
  // A table before the first round (everyone on 0 played) ranks nothing — treat as absent.
  const table: Table | null = rows.length && rows.some((r) => r.played > 0) ? { rows, byId: new Map(rows.filter((r) => r.teamId).map((r) => [r.teamId!, r])) } : null;
  const withStats = Boolean(STAT_MAP[sport]) || BOX_SCORE_SPORTS.includes(sport);
  const withPeriods = PERIOD_POINT_SPORTS.includes(sport);
  const [home, away, abs, lineups] = await Promise.all([
    sideDossier(sport, m.home.id, m.home.name, hh.homeRecent, table, m.startTime, withStats, withPeriods),
    sideDossier(sport, m.away.id, m.away.name, hh.awayRecent, table, m.startTime, withStats, withPeriods),
    INDIVIDUAL.includes(sport) ? Promise.resolve({ home: null, away: null }) : absences(m.id),
    lineupStatus(m.id, m.startTime, asOf),
  ]);
  if (!home.recent.length && !away.recent.length && !hh.meetings.length && !table) return null;
  home.absences = abs.home;
  away.absences = abs.away;
  const h2h: H2HMatch[] = hh.meetings
    .filter((x) => new Date(x.date) < new Date(m.startTime))
    .slice(0, 10)
    .map((x) => {
      const sameVenue = m.home.id ? x.homeId === m.home.id : participantSimilarity(x.homeName, m.home.name) >= 0.9;
      const hs = sameVenue ? x.homeScore : x.awayScore;
      const as = sameVenue ? x.awayScore : x.homeScore;
      return { date: x.date, homeName: x.homeName, homeScore: x.homeScore, awayScore: x.awayScore, sameVenue, winner: hs > as ? "home" : hs < as ? "away" : "draw" };
    });
  const d: EventDossier = {
    sport,
    home,
    away,
    // No meetings in the feed = unknown, not "they never met" (the feed is not exhaustive).
    h2h: h2h.length ? h2h : null,
    lineups,
    context: contextOf(sport, m, table),
    sources: [FS_SOURCE],
    fetchedAt: asOf.toISOString(),
  };
  return swapped ? swapDossier(d) : d;
}

/**
 * What the other Polish bookmakers think of an event already linked to
 * Flashscore. Not cached: prices move and the bodies are large.
 */
export async function flashscoreMarket(sport: Sport, id: string, swapped: boolean, finished = false): Promise<MarketConsensus> {
  const text = await get(`${ODDS}?_hash=oce&eventId=${encodeURIComponent(id)}&projectId=2&geoIpCode=PL&geoIpSubdivisionCode=PL14`, 0, false);
  return parseMarketOdds(text ? JSON.parse(text) : null, sport, swapped, finished);
}

/** Final result of an event already linked to Flashscore; the score is in the caller's home/away order. */
export async function flashscoreResult(sport: Sport, id: string, swapped: boolean): Promise<FinalResult | null> {
  const core = await feed(`dc_1_${id}`, 0);
  const quick = parseFinalResult(sport, core, [], swapped);
  const needsPeriods = /DA÷3¬/.test(core) && (sport === "hockey" || /DB÷1[01]¬/.test(core));
  if (!needsPeriods) return quick;
  const periods = parsePeriodScores(await feed(`df_sur_1_${id}`, 0));
  // Hockey always settles on 60 minutes: without the periods the score could include overtime.
  if (sport === "hockey" && periods.length < 3) return null;
  return parseFinalResult(sport, core, periods, swapped);
}

export async function flashscoreHealth(): Promise<{ ok: boolean; detail: string }> {
  try {
    const today = warsawDate();
    const list = parseDayList(await get(`${FEED}f_1_0_${warsawOffsetHours(today)}_en_1`, 0, true));
    return list.length ? { ok: true, detail: `Feed odpowiada (${list.length} meczów piłkarskich dziś)` } : { ok: false, detail: "Pusta lista meczów — format mógł się zmienić" };
  } catch (e) {
    return { ok: false, detail: e instanceof Error ? e.message : String(e) };
  }
}
