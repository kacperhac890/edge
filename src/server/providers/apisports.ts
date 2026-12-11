import "server-only";
import { z } from "zod";
import type { EventStatus, Sport } from "@/lib/domain";
import { env } from "../env";
import { fetchJson } from "../lib/http";
import type {
  Absence,
  CalendarProvider,
  EventDossier,
  FinalResult,
  NormalizedEvent,
  RecentMatch,
  ResultsProvider,
  SideDossier,
  StatsProvider,
} from "./types";

/**
 * API-Sports (api-sports.io) — licensed multi-sport data. One key, separate
 * daily quotas per sport. Header: x-apisports-key.
 *
 * Coverage implemented:
 *  - calendar + results: football, basketball, hockey, volleyball, handball, baseball, rugby
 *  - dossier (model inputs):
 *      football   — xG/xGA from per-fixture statistics ("expected_goals"), injuries,
 *                   lineups, H2H, standings
 *      basketball — ORtg/DRtg/pace derived from team box scores
 *      handball / rugby — goals/points for/against from recent results
 *      volleyball — points-won share from set scores
 *      hockey / baseball — results only (xG, GSAx and starter FIP are not in this
 *                   feed) → the engine marks these "Niewystarczające dane"
 */

const BASE: Partial<Record<Sport, string>> = {
  football: "https://v3.football.api-sports.io",
  basketball: "https://v1.basketball.api-sports.io",
  hockey: "https://v1.hockey.api-sports.io",
  volleyball: "https://v1.volleyball.api-sports.io",
  handball: "https://v1.handball.api-sports.io",
  baseball: "https://v1.baseball.api-sports.io",
  rugby: "https://v1.rugby.api-sports.io",
};
const SPORTS = Object.keys(BASE) as Sport[];
const SOURCE = "apisports";

const Envelope = z.object({
  errors: z.union([z.array(z.unknown()), z.record(z.string(), z.unknown())]).optional(),
  results: z.number().optional(),
  response: z.array(z.unknown()),
});

const Team = z.object({ id: z.number(), name: z.string() });
const FootballFixture = z.object({
  fixture: z.object({ id: z.number(), date: z.string(), status: z.object({ short: z.string() }) }),
  league: z.object({ id: z.number(), name: z.string(), country: z.string().nullable().optional(), season: z.number(), round: z.string().nullable().optional() }),
  teams: z.object({ home: Team, away: Team }),
  goals: z.object({ home: z.number().nullable(), away: z.number().nullable() }),
});
const Score = z.union([z.number(), z.object({ total: z.number().nullable().optional() }).passthrough()]).nullable().optional();
const Game = z.object({
  id: z.number(),
  date: z.string(),
  status: z.object({ short: z.string() }),
  league: z.object({ id: z.number(), name: z.string(), season: z.union([z.number(), z.string()]).optional() }),
  country: z.object({ name: z.string().nullable().optional() }).nullable().optional(),
  teams: z.object({ home: Team, away: Team }),
  scores: z.object({ home: Score, away: Score }).passthrough().optional(),
  periods: z.record(z.string(), z.object({ home: z.number().nullable(), away: z.number().nullable() }).nullable()).optional(),
});

async function call(sport: Sport, path: string, ttl?: number) {
  const base = BASE[sport];
  if (!base || !env.apiSportsKey) throw new Error("API-Sports not configured");
  const data = await fetchJson({
    source: `${SOURCE}:${sport}`,
    url: `${base}${path}`,
    headers: { "x-apisports-key": env.apiSportsKey },
    schema: Envelope,
    ttl,
    minIntervalMs: 220,
  });
  const errs = data.errors;
  if (errs && (Array.isArray(errs) ? errs.length : Object.keys(errs).length)) {
    throw new Error(`API-Sports: ${JSON.stringify(errs).slice(0, 200)}`);
  }
  return data.response;
}

function mapStatus(short: string): EventStatus {
  if (["NS", "TBD"].includes(short)) return "scheduled";
  if (["FT", "AET", "PEN", "AOT", "AP", "AW"].includes(short)) return "finished";
  if (["PST", "SUSP", "INT"].includes(short)) return "postponed";
  if (["CANC", "ABD", "AWD", "WO"].includes(short)) return "cancelled";
  return "live";
}

const scoreOf = (s: z.infer<typeof Score>) => (s == null ? null : typeof s === "number" ? s : (s.total ?? null));

function normalizeFootball(f: z.infer<typeof FootballFixture>): NormalizedEvent {
  const friendly = /friend/i.test(f.league.name);
  return {
    source: SOURCE,
    sourceEventId: `football:${f.fixture.id}`,
    sport: "football",
    competition: { id: `af-${f.league.id}`, name: f.league.name, country: f.league.country ?? null, tier: null, isFriendly: friendly },
    home: { id: `af-t${f.teams.home.id}`, name: f.teams.home.name },
    away: { id: `af-t${f.teams.away.id}`, name: f.teams.away.name },
    startTime: new Date(f.fixture.date).toISOString(),
    status: mapStatus(f.fixture.status.short),
    details: { leagueId: f.league.id, season: f.league.season, round: f.league.round ?? null, homeTeamId: f.teams.home.id, awayTeamId: f.teams.away.id },
  };
}

function normalizeGame(sport: Sport, g: z.infer<typeof Game>): NormalizedEvent {
  return {
    source: SOURCE,
    sourceEventId: `${sport}:${g.id}`,
    sport,
    competition: { id: `as-${sport}-${g.league.id}`, name: g.league.name, country: g.country?.name ?? null, tier: null, isFriendly: /friend/i.test(g.league.name) },
    home: { id: `as-${sport}-t${g.teams.home.id}`, name: g.teams.home.name },
    away: { id: `as-${sport}-t${g.teams.away.id}`, name: g.teams.away.name },
    startTime: new Date(g.date).toISOString(),
    status: mapStatus(g.status.short),
    details: { leagueId: g.league.id, season: g.league.season ?? null, homeTeamId: g.teams.home.id, awayTeamId: g.teams.away.id },
  };
}

export const apiSportsCalendar: CalendarProvider = {
  info: {
    id: SOURCE,
    name: "API-Sports",
    kind: ["calendar", "stats", "lineups", "results"],
    sports: SPORTS,
    configured: Boolean(env.apiSportsKey),
    demo: false,
    docsUrl: "https://api-sports.io/documentation",
    envVar: "APISPORTS_KEY",
    pricing: "Free 100 req/dzień na dyscyplinę; płatne od ok. 19 USD/mies. (7 500 req/dzień) — wg cennika dostawcy",
    limits: "Limit dzienny per dyscyplina, ok. 10 req/min na planie free",
    notes: "Licencjonowane dane: terminarze, wyniki, składy, kontuzje (piłka), statystyki meczowe. Brak xG dla hokeja i FIP miotaczy.",
  },
  async health() {
    try {
      const r = await fetchJson({
        source: `${SOURCE}:football`,
        url: `${BASE.football}/status`,
        headers: { "x-apisports-key": env.apiSportsKey ?? "" },
        schema: z.object({ response: z.unknown() }),
      });
      return { ok: true, detail: JSON.stringify(r.response).slice(0, 160) };
    } catch (e) {
      return { ok: false, detail: (e as Error).message };
    }
  },
  async fetchEvents(date, sports) {
    const out: NormalizedEvent[] = [];
    for (const sport of sports.filter((s) => BASE[s])) {
      if (sport === "football") {
        const rows = await call("football", `/fixtures?date=${date}&timezone=Europe/Warsaw`, 600);
        for (const r of rows) {
          const p = FootballFixture.safeParse(r);
          if (p.success) out.push(normalizeFootball(p.data));
        }
      } else {
        const rows = await call(sport, `/games?date=${date}&timezone=Europe/Warsaw`, 600);
        for (const r of rows) {
          const p = Game.safeParse(r);
          if (p.success) out.push(normalizeGame(sport, p.data));
        }
      }
    }
    return out;
  },
};

// ───────────────────────────── Dossiers ─────────────────────────────
const Injury = z.object({
  player: z.object({ name: z.string(), type: z.string().nullable().optional(), reason: z.string().nullable().optional() }),
  team: z.object({ id: z.number() }),
});
const FixtureStats = z.object({
  team: z.object({ id: z.number() }),
  statistics: z.array(z.object({ type: z.string(), value: z.union([z.number(), z.string(), z.null()]) })),
});
const Lineup = z.object({ team: z.object({ id: z.number() }), startXI: z.array(z.unknown()).nullable().optional() });
const Standing = z.object({
  league: z.object({ standings: z.array(z.array(z.object({ rank: z.number(), points: z.number(), team: z.object({ id: z.number() }), all: z.object({ played: z.number() }) }))) }),
});

const num = (v: unknown) => (typeof v === "number" ? v : typeof v === "string" ? Number.parseFloat(v) : NaN);

async function footballSide(teamId: number, beforeIso: string): Promise<{ recent: RecentMatch[]; xgFor: number[]; xgAgainst: number[]; lastDate: string | null }> {
  const rows = await call("football", `/fixtures?team=${teamId}&last=8&status=FT-AET-PEN`, 3600 * 6);
  const fixtures = rows.map((r) => FootballFixture.safeParse(r)).flatMap((p) => (p.success ? [p.data] : [])).filter((f) => f.fixture.date < beforeIso);
  const recent: RecentMatch[] = [];
  const xgFor: number[] = [];
  const xgAgainst: number[] = [];
  for (const f of fixtures.slice(0, 8)) {
    const home = f.teams.home.id === teamId;
    const stats = await call("football", `/fixtures/statistics?fixture=${f.fixture.id}`, 3600 * 24 * 30).catch(() => []);
    const parsed = stats.map((s) => FixtureStats.safeParse(s)).flatMap((p) => (p.success ? [p.data] : []));
    const own = parsed.find((s) => s.team.id === teamId);
    const opp = parsed.find((s) => s.team.id !== teamId);
    const xg = (s?: z.infer<typeof FixtureStats>) => num(s?.statistics.find((x) => x.type === "expected_goals")?.value);
    const metrics: Record<string, number> = {};
    if (!Number.isNaN(xg(own)) && !Number.isNaN(xg(opp))) {
      metrics.xg_for = xg(own);
      metrics.xg_against = xg(opp);
      xgFor.push(metrics.xg_for);
      xgAgainst.push(metrics.xg_against);
    }
    recent.push({
      date: f.fixture.date.slice(0, 10),
      opponent: home ? f.teams.away.name : f.teams.home.name,
      opponentId: `${home ? f.teams.away.id : f.teams.home.id}`,
      opponentStrength: null, // set from standings when available
      home,
      scored: (home ? f.goals.home : f.goals.away) ?? 0,
      conceded: (home ? f.goals.away : f.goals.home) ?? 0,
      metrics,
    });
  }
  return { recent, xgFor, xgAgainst, lastDate: fixtures[0]?.fixture.date ?? null };
}

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);

async function footballDossier(ev: NormalizedEvent & { id: string }, asOf: Date): Promise<EventDossier | null> {
  const d = ev.details as { leagueId: number; season: number; homeTeamId: number; awayTeamId: number };
  const fixtureId = ev.sourceEventId.split(":")[1];
  const [h, a] = await Promise.all([footballSide(d.homeTeamId, ev.startTime), footballSide(d.awayTeamId, ev.startTime)]);
  const injuriesRaw = await call("football", `/injuries?fixture=${fixtureId}`, 1800).catch(() => null);
  const lineupsRaw = await call("football", `/fixtures/lineups?fixture=${fixtureId}`, 600).catch(() => null);
  const h2hRaw = await call("football", `/fixtures/headtohead?h2h=${d.homeTeamId}-${d.awayTeamId}&last=6`, 3600 * 24).catch(() => null);
  const standingsRaw = await call("football", `/standings?league=${d.leagueId}&season=${d.season}`, 3600 * 6).catch(() => null);

  const table = standingsRaw?.map((s) => Standing.safeParse(s)).find((p) => p.success);
  const rows = table && table.success ? table.data.league.standings.flat() : [];
  // Opponent strength from the current table: 1 = leader, 0 = bottom.
  const strengthOfId = (id: string | undefined) => {
    const r = rows.find((x) => `${x.team.id}` === id);
    return r && rows.length > 1 ? 1 - (r.rank - 1) / (rows.length - 1) : null;
  };
  for (const s of [h, a]) for (const m of s.recent) m.opponentStrength = strengthOfId(m.opponentId);
  const standingFor = (id: number) => {
    const r = rows.find((x) => x.team.id === id);
    return r ? { position: r.rank, of: rows.length, points: r.points, played: r.all.played } : null;
  };

  const injuries = injuriesRaw === null ? null : injuriesRaw.map((x) => Injury.safeParse(x)).flatMap((p) => (p.success ? [p.data] : []));
  const absencesFor = (teamId: number): Absence[] | null =>
    injuries === null
      ? null
      : injuries
          .filter((x) => x.team.id === teamId)
          .map((x) => ({
            player: x.player.name,
            role: "zawodnik",
            // The feed carries no importance metric; treat as moderate, unconfirmed share.
            importance: 0.12,
            reason: /suspend|card/i.test(x.player.reason ?? "") ? "suspension" : /ill/i.test(x.player.reason ?? "") ? "illness" : "injury",
            status: /question|doubt/i.test(x.player.type ?? "") ? "doubtful" : "out",
            confirmed: true,
            source: "API-Sports /injuries",
          }));
  const lineups = lineupsRaw?.map((x) => Lineup.safeParse(x)).flatMap((p) => (p.success ? [p.data] : [])) ?? [];
  const lineupStatus = lineups.length === 2 && lineups.every((l) => (l.startXI?.length ?? 0) >= 11) ? "confirmed" : "unknown";

  const h2h = h2hRaw === null
    ? null
    : h2hRaw.map((x) => FootballFixture.safeParse(x)).flatMap((p) => (p.success ? [p.data] : [])).filter((f) => f.goals.home != null).map((f) => {
        const sameVenue = f.teams.home.id === d.homeTeamId;
        const hs = (sameVenue ? f.goals.home : f.goals.away) ?? 0;
        const as = (sameVenue ? f.goals.away : f.goals.home) ?? 0;
        return { date: f.fixture.date.slice(0, 10), homeName: f.teams.home.name, homeScore: f.goals.home ?? 0, awayScore: f.goals.away ?? 0, sameVenue, winner: hs > as ? "home" : hs < as ? "away" : "draw" } as const;
      });

  const side = (s: typeof h, id: number): SideDossier => {
    const restDays = s.lastDate ? Math.floor((new Date(ev.startTime).getTime() - new Date(s.lastDate).getTime()) / 864e5) : null;
    return {
      recent: s.recent,
      metrics: {
        ...(s.xgFor.length ? { xg_for: avg(s.xgFor), xg_against: avg(s.xgAgainst) } : {}),
      },
      sample: s.xgFor.length,
      rating: null,
      absences: absencesFor(id),
      restDays,
      matchesLast14d: s.recent.filter((r) => new Date(ev.startTime).getTime() - new Date(r.date).getTime() <= 14 * 864e5).length,
      standing: standingFor(id),
    };
  };
  return {
    sport: "football",
    home: side(h, d.homeTeamId),
    away: side(a, d.awayTeamId),
    h2h,
    lineups: { status: lineupStatus, updatedAt: lineupStatus === "confirmed" ? asOf.toISOString() : null },
    context: { neutralVenue: false, importance: "unknown", stage: (ev.details?.round as string) ?? null, surface: null, bestOf: null, weather: null, leagueAvg: null, format: null },
    sources: ["API-Sports fixtures", "API-Sports statistics", "API-Sports injuries", "API-Sports lineups", "API-Sports standings"],
    fetchedAt: asOf.toISOString(),
  };
}

const TeamGameStats = z.object({
  team: z.object({ id: z.number() }),
  field_goals: z.object({ attempts: z.number().nullable().optional() }).passthrough().optional(),
  freethrows_goals: z.object({ attempts: z.number().nullable().optional() }).passthrough().optional(),
  rebounds: z.object({ offence: z.number().nullable().optional() }).passthrough().optional(),
  turnovers: z.number().nullable().optional(),
});

async function gameSide(sport: Sport, teamId: number, season: unknown, beforeIso: string) {
  const rows = await call(sport, `/games?team=${teamId}&season=${season}`, 3600 * 6);
  const games = rows
    .map((r) => Game.safeParse(r))
    .flatMap((p) => (p.success ? [p.data] : []))
    .filter((g) => mapStatus(g.status.short) === "finished" && g.date < beforeIso)
    .sort((x, y) => y.date.localeCompare(x.date))
    .slice(0, 10);
  return games;
}

async function genericDossier(ev: NormalizedEvent & { id: string }, asOf: Date): Promise<EventDossier | null> {
  const sport = ev.sport;
  const d = ev.details as { season: unknown; homeTeamId: number; awayTeamId: number };
  const sideFor = async (teamId: number): Promise<SideDossier> => {
    const games = await gameSide(sport, teamId, d.season, ev.startTime);
    const recent: RecentMatch[] = games.map((g) => {
      const home = g.teams.home.id === teamId;
      const hs = scoreOf(g.scores?.home) ?? 0;
      const as = scoreOf(g.scores?.away) ?? 0;
      const metrics: Record<string, number> = {};
      if (sport === "volleyball" && g.periods) {
        let own = 0;
        let tot = 0;
        for (const p of Object.values(g.periods)) {
          if (!p || p.home == null || p.away == null) continue;
          own += home ? p.home : p.away;
          tot += p.home + p.away;
        }
        if (tot > 0) metrics.points_won_pct = own / tot;
      }
      return { date: g.date.slice(0, 10), opponent: home ? g.teams.away.name : g.teams.home.name, opponentStrength: null, home, scored: home ? hs : as, conceded: home ? as : hs, metrics };
    });
    const metrics: Record<string, number> = {};
    if (recent.length >= 3) {
      const sc = avg(recent.map((r) => r.scored));
      const co = avg(recent.map((r) => r.conceded));
      if (sport === "handball") Object.assign(metrics, { goals_for: sc, goals_against: co });
      if (sport === "rugby") Object.assign(metrics, { points_for: sc, points_against: co });
      if (sport === "baseball") Object.assign(metrics, { runs_for: sc, runs_against: co });
      if (sport === "volleyball") {
        const pw = recent.map((r) => r.metrics?.points_won_pct).filter((x): x is number => x != null);
        if (pw.length >= 3) metrics.points_won_pct = avg(pw);
      }
      if (sport === "basketball") {
        // Possessions ≈ FGA + 0.44·FTA − OREB + TOV, from team box scores.
        const ortg: number[] = [];
        const drtg: number[] = [];
        const pace: number[] = [];
        for (const g of games.slice(0, 8)) {
          const st = await call("basketball", `/games/statistics/teams?id=${g.id}`, 3600 * 24 * 30).catch(() => []);
          const parsed = st.map((x) => TeamGameStats.safeParse(x)).flatMap((p) => (p.success ? [p.data] : []));
          const poss = (s?: z.infer<typeof TeamGameStats>) =>
            s ? (s.field_goals?.attempts ?? NaN) + 0.44 * (s.freethrows_goals?.attempts ?? NaN) - (s.rebounds?.offence ?? NaN) + (s.turnovers ?? NaN) : NaN;
          const own = parsed.find((x) => x.team.id === teamId);
          const opp = parsed.find((x) => x.team.id !== teamId);
          const p = (poss(own) + poss(opp)) / 2;
          if (!Number.isFinite(p) || p <= 0) continue;
          const home = g.teams.home.id === teamId;
          const pf = scoreOf(home ? g.scores?.home : g.scores?.away) ?? NaN;
          const pa = scoreOf(home ? g.scores?.away : g.scores?.home) ?? NaN;
          ortg.push((100 * pf) / p);
          drtg.push((100 * pa) / p);
          pace.push(p);
        }
        if (ortg.length >= 3) Object.assign(metrics, { ortg: avg(ortg), drtg: avg(drtg), pace: avg(pace), net_rtg: avg(ortg) - avg(drtg) });
      }
    }
    const last = games[0]?.date;
    return {
      recent,
      metrics,
      sample: recent.length,
      rating: null,
      absences: null,
      restDays: last ? Math.floor((new Date(ev.startTime).getTime() - new Date(last).getTime()) / 864e5) : null,
      matchesLast14d: recent.filter((r) => new Date(ev.startTime).getTime() - new Date(r.date).getTime() <= 14 * 864e5).length,
      standing: null,
    };
  };
  const [home, away] = await Promise.all([sideFor(d.homeTeamId), sideFor(d.awayTeamId)]);
  return {
    sport,
    home,
    away,
    h2h: null,
    lineups: { status: "unknown", updatedAt: null },
    context: { neutralVenue: false, importance: "unknown", stage: null, surface: null, bestOf: null, weather: null, leagueAvg: null, format: null },
    sources: [`API-Sports ${sport}`],
    fetchedAt: asOf.toISOString(),
  };
}

export const apiSportsStats: StatsProvider = {
  info: { ...apiSportsCalendar.info, kind: ["stats", "lineups"] },
  async fetchDossier(ev, asOf) {
    if (!BASE[ev.sport] || ev.source !== SOURCE) return null;
    return ev.sport === "football" ? footballDossier(ev, asOf) : genericDossier(ev, asOf);
  },
};

export const apiSportsResults: ResultsProvider = {
  info: { ...apiSportsCalendar.info, kind: ["results"] },
  async fetchResult(ev): Promise<FinalResult | null> {
    if (!BASE[ev.sport] || ev.source !== SOURCE) return null;
    const id = ev.sourceEventId.split(":")[1];
    if (ev.sport === "football") {
      const rows = await call("football", `/fixtures?id=${id}`);
      const f = FootballFixture.safeParse(rows[0]);
      if (!f.success) return null;
      const st = mapStatus(f.data.fixture.status.short);
      const h = f.data.goals.home ?? 0;
      const a = f.data.goals.away ?? 0;
      return { status: st, home: h, away: a, detail: {}, label: `${h}:${a}` };
    }
    const rows = await call(ev.sport, `/games?id=${id}`);
    const g = Game.safeParse(rows[0]);
    if (!g.success) return null;
    const st = mapStatus(g.data.status.short);
    let h = scoreOf(g.data.scores?.home) ?? 0;
    let a = scoreOf(g.data.scores?.away) ?? 0;
    const detail: FinalResult["detail"] = {};
    if (ev.sport === "hockey" && g.data.periods) {
      // Regulation = sum of the three periods; markets settle on 60 minutes.
      const p = ["first", "second", "third"].map((k) => g.data.periods?.[k]).filter(Boolean) as Array<{ home: number | null; away: number | null }>;
      if (p.length === 3) {
        const rh = p.reduce((s, x) => s + (x.home ?? 0), 0);
        const ra = p.reduce((s, x) => s + (x.away ?? 0), 0);
        detail.afterRegulation = { home: rh, away: ra };
        const label = `${rh}:${ra}${rh === ra ? ` (${h}:${a} po dogr.)` : ""}`;
        h = rh;
        a = ra;
        return { status: st, home: h, away: a, detail, label };
      }
    }
    return { status: st, home: h, away: a, detail, label: `${h}:${a}` };
  },
};
