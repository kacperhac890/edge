import "server-only";
import { z } from "zod";
import { addDays } from "@/lib/time";
import { env } from "../env";
import { fetchJson } from "../lib/http";
import type { CalendarProvider, EventDossier, FinalResult, NormalizedEvent, RecentMatch, ResultsProvider, StatsProvider } from "./types";

/**
 * api-tennis.com — ATP / WTA / ITF / Challenger. Auth: APIkey query parameter.
 * Serve/return points won are computed from per-match statistics of each
 * player's recent matches (last 90 days).
 */
const BASE = "https://api.api-tennis.com/tennis/";
const SOURCE = "apitennis";

const Stat = z.object({
  player_key: z.union([z.string(), z.number()]).optional(),
  stat_period: z.string().optional(),
  stat_name: z.string(),
  stat_won: z.union([z.string(), z.number()]).nullable().optional(),
  stat_total: z.union([z.string(), z.number()]).nullable().optional(),
});
const Fixture = z.object({
  event_key: z.union([z.string(), z.number()]),
  event_date: z.string(),
  event_time: z.string(),
  event_first_player: z.string(),
  first_player_key: z.union([z.string(), z.number()]),
  event_second_player: z.string(),
  second_player_key: z.union([z.string(), z.number()]),
  event_final_result: z.string().nullable().optional(),
  event_winner: z.string().nullable().optional(),
  event_status: z.string().nullable().optional(),
  event_type_type: z.string().nullable().optional(),
  tournament_name: z.string(),
  tournament_key: z.union([z.string(), z.number()]),
  tournament_round: z.string().nullable().optional(),
  scores: z.array(z.object({ score_first: z.union([z.string(), z.number()]), score_second: z.union([z.string(), z.number()]), score_set: z.union([z.string(), z.number()]) })).optional(),
  statistics: z.array(Stat).optional(),
});
const Env = z.object({ success: z.union([z.number(), z.boolean()]), result: z.array(z.unknown()).optional() });

async function call(params: Record<string, string>, ttl?: number) {
  if (!env.apiTennisKey) throw new Error("api-tennis not configured");
  const qs = new URLSearchParams({ ...params, APIkey: env.apiTennisKey, timezone: "Europe/Warsaw" });
  const r = await fetchJson({ source: SOURCE, url: `${BASE}?${qs}`, schema: Env, ttl, minIntervalMs: 300 });
  return (r.result ?? []).map((x) => Fixture.safeParse(x)).flatMap((p) => (p.success ? [p.data] : []));
}

const toIso = (date: string, time: string) => new Date(`${date}T${time || "12:00"}:00+01:00`).toISOString();

function status(s?: string | null): NormalizedEvent["status"] {
  if (!s || s === "" || /not started/i.test(s)) return "scheduled";
  if (/finished|retired|walk/i.test(s)) return "finished";
  if (/cancel/i.test(s)) return "cancelled";
  if (/postpon/i.test(s)) return "postponed";
  return "live";
}

const surfaceOf = (name: string): EventDossier["context"]["surface"] =>
  /clay/i.test(name) ? "clay" : /grass/i.test(name) ? "grass" : /indoor/i.test(name) ? "indoor" : /hard/i.test(name) ? "hard" : null;

export const apiTennisCalendar: CalendarProvider = {
  info: {
    id: SOURCE,
    name: "api-tennis.com",
    kind: ["calendar", "stats", "results"],
    sports: ["tennis"],
    configured: Boolean(env.apiTennisKey),
    demo: false,
    docsUrl: "https://www.api-tennis.com/documentation",
    envVar: "API_TENNIS_KEY",
    pricing: "Starter 40 USD · Premium 60 · Business 80 · Ultra 120 / mies. (14 dni trial)",
    limits: "Starter 8 000 req/dzień · Premium 80 000 · Business 200 000",
    notes: "Terminarz, wyniki, statystyki serwisu/returnu per mecz, H2H. Brak informacji o kontuzjach.",
  },
  async fetchEvents(date, sports) {
    if (!sports.includes("tennis")) return [];
    const rows = await call({ method: "get_fixtures", date_start: date, date_stop: date }, 600);
    return rows
      .filter((f) => !/doubles/i.test(f.event_type_type ?? ""))
      .map((f) => ({
        source: SOURCE,
        sourceEventId: `tennis:${f.event_key}`,
        sport: "tennis" as const,
        competition: { id: `at-${f.tournament_key}`, name: f.tournament_name, country: null, tier: /itf/i.test(f.event_type_type ?? "") ? 3 : /challenger/i.test(f.event_type_type ?? "") ? 2 : 1, isFriendly: /exhibition/i.test(f.event_type_type ?? "") },
        home: { id: `at-p${f.first_player_key}`, name: f.event_first_player },
        away: { id: `at-p${f.second_player_key}`, name: f.event_second_player },
        startTime: toIso(f.event_date, f.event_time),
        status: status(f.event_status),
        details: { firstKey: String(f.first_player_key), secondKey: String(f.second_player_key), tournament: f.tournament_name, round: f.tournament_round ?? null },
      }));
  },
};

function serveReturn(matches: z.infer<typeof Fixture>[], playerKey: string) {
  let spW = 0, spT = 0, rpW = 0, rpT = 0;
  const recent: RecentMatch[] = [];
  for (const m of matches) {
    const first = String(m.first_player_key) === playerKey;
    const own = (m.statistics ?? []).filter((s) => String(s.player_key) === playerKey && (s.stat_period ?? "match") === "match");
    const sv = own.find((s) => /service points won/i.test(s.stat_name));
    const rt = own.find((s) => /(return|receiving) points won/i.test(s.stat_name));
    const metrics: Record<string, number> = {};
    const n = (v: unknown) => (v == null ? NaN : Number(v));
    if (sv && n(sv.stat_total) > 0) {
      spW += n(sv.stat_won);
      spT += n(sv.stat_total);
      metrics.serve_points_won = n(sv.stat_won) / n(sv.stat_total);
    }
    if (rt && n(rt.stat_total) > 0) {
      rpW += n(rt.stat_won);
      rpT += n(rt.stat_total);
      metrics.return_points_won = n(rt.stat_won) / n(rt.stat_total);
    }
    const sets = m.scores ?? [];
    const won = sets.filter((s) => (first ? Number(s.score_first) > Number(s.score_second) : Number(s.score_second) > Number(s.score_first))).length;
    recent.push({ date: m.event_date, opponent: first ? m.event_second_player : m.event_first_player, opponentStrength: null, home: true, scored: won, conceded: sets.length - won, metrics, load: sets.length });
  }
  return { recent, spw: spT ? spW / spT : null, rpw: rpT ? rpW / rpT : null, sample: matches.length };
}

export const apiTennisStats: StatsProvider = {
  info: { ...apiTennisCalendar.info, kind: ["stats"] },
  async fetchDossier(ev, asOf) {
    if (ev.source !== SOURCE) return null;
    const d = ev.details as { firstKey: string; secondKey: string; tournament: string };
    const since = addDays(ev.startTime.slice(0, 10), -90);
    const until = addDays(ev.startTime.slice(0, 10), -1);
    const [a, b, h2hRows] = await Promise.all([
      call({ method: "get_fixtures", player_key: d.firstKey, date_start: since, date_stop: until }, 3600 * 6),
      call({ method: "get_fixtures", player_key: d.secondKey, date_start: since, date_stop: until }, 3600 * 6),
      call({ method: "get_H2H", first_player_key: d.firstKey, second_player_key: d.secondKey }, 3600 * 24).catch(() => null),
    ]);
    const finished = (xs: typeof a) => xs.filter((m) => status(m.event_status) === "finished").sort((x, y) => y.event_date.localeCompare(x.event_date)).slice(0, 12);
    const sa = serveReturn(finished(a), d.firstKey);
    const sb = serveReturn(finished(b), d.secondKey);
    const week = (r: RecentMatch[]) => r.filter((m) => new Date(ev.startTime).getTime() - new Date(m.date).getTime() <= 7 * 864e5).reduce((s, m) => s + (m.load ?? 0), 0);
    const side = (s: typeof sa) => ({
      recent: s.recent,
      metrics: { ...(s.spw != null ? { serve_points_won: s.spw } : {}), ...(s.rpw != null ? { return_points_won: s.rpw } : {}), load_sets_7d: week(s.recent) },
      sample: s.sample,
      rating: null,
      absences: [],
      restDays: s.recent[0] ? Math.floor((new Date(ev.startTime).getTime() - new Date(s.recent[0].date).getTime()) / 864e5) : null,
      matchesLast14d: null,
      standing: null,
    });
    return {
      sport: "tennis",
      home: side(sa),
      away: side(sb),
      h2h: h2hRows
        ? h2hRows.slice(0, 6).map((m) => {
            const same = String(m.first_player_key) === d.firstKey;
            const winnerFirst = /first/i.test(m.event_winner ?? "");
            const homeWon = same ? winnerFirst : !winnerFirst;
            return { date: m.event_date, homeName: m.event_first_player, homeScore: 0, awayScore: 0, sameVenue: same, winner: homeWon ? "home" : "away" } as const;
          })
        : null,
      lineups: { status: "confirmed", updatedAt: null },
      context: { neutralVenue: true, importance: "normal", stage: null, surface: surfaceOf(d.tournament), bestOf: /grand slam|atp.*final/i.test(d.tournament) ? 5 : 3, weather: null, leagueAvg: null, format: null },
      sources: ["api-tennis get_fixtures", "api-tennis get_H2H"],
      fetchedAt: asOf.toISOString(),
    };
  },
};

export const apiTennisResults: ResultsProvider = {
  info: { ...apiTennisCalendar.info, kind: ["results"] },
  async fetchResult(ev): Promise<FinalResult | null> {
    if (ev.source !== SOURCE) return null;
    const key = ev.sourceEventId.split(":")[1];
    const rows = await call({ method: "get_fixtures", match_key: key, date_start: ev.startTime.slice(0, 10), date_stop: addDays(ev.startTime.slice(0, 10), 1) });
    const m = rows[0];
    if (!m) return null;
    const st = status(m.event_status);
    const sets = (m.scores ?? []).map((s) => ({ home: Number(s.score_first), away: Number(s.score_second) }));
    const h = sets.filter((s) => s.home > s.away).length;
    const a = sets.filter((s) => s.away > s.home).length;
    return { status: st, home: h, away: a, detail: { sets, retired: /retired|walk/i.test(m.event_status ?? "") }, label: `${h}:${a} (${sets.map((s) => `${s.home}-${s.away}`).join(", ")})` };
  },
};
