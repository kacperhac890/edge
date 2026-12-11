import { BOOKMAKERS, type Bookmaker, type Market, type Selection, type Sport } from "@/lib/domain";
import { SPORT_METRICS } from "@/lib/metrics";
import { warsawToUtc } from "@/lib/time";
import { clamp, hashString, logit, poissonPmf, rng, sigmoid } from "../../engine/math";
import { runModel, type Adjust, type ModelOutput } from "../../engine/models";
import type {
  Absence,
  CalendarProvider,
  EventDossier,
  FinalResult,
  H2HMatch,
  NormalizedEvent,
  OddsEvent,
  OddsProvider,
  OddsQuoteInput,
  RecentMatch,
  ResultsProvider,
  SideDossier,
  StatsProvider,
} from "../types";
import { demoLeagues, trueMetrics, type DemoLeague, type DemoTeam } from "./world";

/**
 * DEMO providers. A hidden "truth" model generates (a) noisy statistics for
 * the engine, (b) bookmaker prices from a market view that is better informed
 * than the engine in some cases, and (c) final results sampled from the truth.
 * The engine therefore faces the same epistemic problem as with real data —
 * nothing is tuned to make its picks win.
 */

const SOURCE = "demo";

const DURATION_MIN: Record<Sport, number> = {
  football: 115,
  basketball: 135,
  tennis: 120,
  volleyball: 120,
  hockey: 150,
  handball: 100,
  baseball: 190,
  rugby: 110,
  cricket: 200,
  table_tennis: 50,
  badminton: 60,
};

const BOOK_MARGIN: Record<Bookmaker, number> = {
  sts: 0.05,
  superbet: 0.045,
  betclic: 0.055,
  fortuna: 0.06,
  betfan: 0.055,
  forbet: 0.065,
  lvbet: 0.06,
  etoto: 0.055,
  fuksiarz: 0.065,
};

interface Fixture {
  event: NormalizedEvent;
  league: DemoLeague;
  home: DemoTeam;
  away: DemoTeam;
  seed: number;
}

interface Hidden {
  truth: ModelOutput;
  market: ModelOutput;
  observed: EventDossier;
}

function gauss(r: () => number) {
  const u = Math.max(1e-9, r());
  const v = r();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

const pick = <T,>(r: () => number, xs: readonly T[]) => xs[Math.floor(r() * xs.length)];

// ───────────────────────────── Fixtures ─────────────────────────────
const slateCache = new Map<string, Fixture[]>();

export function demoFixtures(date: string): Fixture[] {
  const hit = slateCache.get(date);
  if (hit) return hit;
  const out: Fixture[] = [];
  for (const league of demoLeagues()) {
    const r = rng(hashString(`${date}|${league.id}`));
    const order = [...league.teams].sort(() => r() - 0.5);
    const n = Math.min(league.perDay, Math.floor(order.length / 2));
    for (let i = 0; i < n; i++) {
      const home = order[2 * i];
      const away = order[2 * i + 1];
      const startSlot = league.sport === "table_tennis" || league.sport === "badminton" ? 10 + Math.floor(r() * 22) : 22 + Math.floor(r() * 24);
      const hh = Math.floor(startSlot / 2);
      const mm = startSlot % 2 ? (r() < 0.5 ? "30" : "45") : r() < 0.5 ? "00" : "15";
      const start = warsawToUtc(date, `${String(hh).padStart(2, "0")}:${mm}`).toISOString();
      const sourceEventId = `${date}-${league.id}-${i}`;
      out.push({
        league,
        home,
        away,
        seed: hashString(sourceEventId),
        event: {
          source: SOURCE,
          sourceEventId,
          sport: league.sport,
          competition: { id: league.id, name: `${league.name}`, country: league.country, tier: league.tier, isFriendly: league.isFriendly },
          home: { id: home.id, name: home.name },
          away: { id: away.id, name: away.name },
          startTime: start,
          status: "scheduled",
          details: { demo: true, round: `Kolejka ${10 + (hashString(date) % 20)}` },
        },
      });
    }
  }
  out.sort((a, b) => a.event.startTime.localeCompare(b.event.startTime));
  slateCache.set(date, out);
  return out;
}

function statusAt(f: Fixture, asOf: Date): NormalizedEvent["status"] {
  const start = new Date(f.event.startTime).getTime();
  if (asOf.getTime() < start) return "scheduled";
  if (asOf.getTime() < start + DURATION_MIN[f.event.sport] * 60000) return "live";
  return "finished";
}

function findFixture(sourceEventId: string): Fixture | null {
  const date = sourceEventId.slice(0, 10);
  return demoFixtures(date).find((f) => f.event.sourceEventId === sourceEventId) ?? null;
}

// ───────────────────────────── Hidden world ─────────────────────────────
const hiddenCache = new Map<string, Hidden>();

const ROLES: Partial<Record<Sport, string[]>> = {
  football: ["napastnik", "pomocnik", "obrońca", "bramkarz", "skrzydłowy"],
  basketball: ["rozgrywający", "skrzydłowy", "center"],
  hockey: ["bramkarz", "napastnik", "obrońca"],
  volleyball: ["atakujący", "przyjmujący", "libero", "rozgrywający"],
  handball: ["rozgrywający", "skrzydłowy", "obrotowy", "bramkarz"],
  baseball: ["miotacz", "łapacz", "pałkarz"],
  rugby: ["łącznik", "filar", "skrzydłowy"],
  cricket: ["odbijający", "rzucający"],
};
const INITIALS = ["A.", "B.", "D.", "E.", "F.", "G.", "J.", "K.", "L.", "M.", "N.", "P.", "R.", "S.", "T."];
const SURNAMES = ["Varnek", "Ostril", "Kalvo", "Dresk", "Morenu", "Talvik", "Ruskel", "Pemmer", "Joskar", "Wendil", "Haldor", "Brenik", "Selvan", "Ulmaro", "Kestow", "Zarvin"];

const individual = (s: Sport) => s === "tennis" || s === "table_tennis" || s === "badminton";

function sideDossier(f: Fixture, team: DemoTeam, opp: DemoTeam, isHome: boolean, r: () => number, truthMetrics: Record<string, number>, asOf: Date): { side: SideDossier; truthAdj: { offense: number; leak: number }; hiddenAbsence: boolean } {
  const sport = f.event.sport;
  const s = (team.att + team.def) / 2;
  const tier = f.league.tier;
  const noise = tier >= 3 ? 0.1 : tier === 2 ? 0.075 : 0.06;
  const defs = SPORT_METRICS[sport];
  const metrics: Record<string, number> = {};
  for (const def of defs) {
    const v = truthMetrics[def.key];
    if (v == null) continue;
    if (!def.model && tier >= 3 && r() < 0.5) continue; // lower leagues: patchy advanced data
    metrics[def.key] = v * (1 + gauss(r) * noise * (def.model ? 1 : 0.6));
  }
  // Rare: a model input missing entirely for one side.
  if (r() < 0.035) {
    const modelKeys = defs.filter((d) => d.model).map((d) => d.key);
    delete metrics[pick(r, modelKeys)];
  }

  // Recent matches, opponent strength recorded.
  const weakSchedule = r() < 0.1;
  const volatile = team.style > 0.86;
  const recent: RecentMatch[] = [];
  const startMs = new Date(f.event.startTime).getTime();
  let dayCursor = 3 + Math.floor(r() * 5);
  for (let i = 0; i < 10; i++) {
    const os = weakSchedule && i < 7 ? 0.08 + r() * 0.27 : 0.15 + r() * 0.75;
    const diff = s - os;
    const m: Record<string, number> = {};
    for (const def of defs.filter((d) => d.model)) {
      const v = truthMetrics[def.key];
      if (v == null) continue;
      const raw = def.better === "low" ? v / (1 - 0.35 * (os - 0.5)) : v / (1 + 0.35 * (os - 0.5));
      m[def.key] = raw * (1 + gauss(r) * (volatile ? 0.24 : 0.15));
    }
    const [sc, co] = recentScore(sport, truthMetrics, s, os, diff, r, volatile);
    recent.push({
      date: new Date(startMs - dayCursor * 864e5).toISOString().slice(0, 10),
      opponent: `${pick(r, ["Rywal", "Przeciwnik"])} #${1 + Math.floor(r() * 20)}`,
      opponentStrength: Math.round(os * 100) / 100,
      home: r() < 0.5,
      scored: sc,
      conceded: co,
      metrics: m,
    });
    dayCursor += individual(sport) ? 1 + Math.floor(r() * 3) : 3 + Math.floor(r() * 5);
  }

  // Absences
  const truthAdj = { offense: 1, leak: 1 };
  let absences: Absence[] | null = [];
  let hiddenAbsence = false;
  const roles = ROLES[sport];
  if (individual(sport)) {
    absences = [];
  } else {
    const roll = r();
    if (roll < 0.13) {
      absences = null;
      if (r() < 0.45) {
        hiddenAbsence = true;
        truthAdj.offense *= 0.86;
        truthAdj.leak *= 1.07;
      }
    } else if (roll < 0.27) {
      const k = 1 + Math.floor(r() * 3);
      for (let i = 0; i < k; i++) {
        absences.push({
          player: `${pick(r, INITIALS)} ${pick(r, SURNAMES)}`,
          role: pick(r, roles ?? ["zawodnik"]),
          importance: Math.round((0.17 + r() * 0.26) * 100) / 100,
          reason: pick(r, ["injury", "injury", "suspension", "illness"] as const),
          status: r() < 0.72 ? "out" : "doubtful",
          confirmed: r() < 0.82,
          source: "demo-absences",
        });
      }
    } else {
      const k = Math.floor(r() * 3);
      for (let i = 0; i < k; i++) {
        absences.push({
          player: `${pick(r, INITIALS)} ${pick(r, SURNAMES)}`,
          role: pick(r, roles ?? ["zawodnik"]),
          importance: Math.round((0.03 + r() * 0.09) * 100) / 100,
          reason: pick(r, ["injury", "suspension", "illness", "other"] as const),
          status: r() < 0.8 ? "out" : "doubtful",
          confirmed: r() < 0.9,
          source: "demo-absences",
        });
      }
    }
    if (absences) {
      const load = absences.reduce((a, x) => a + x.importance * (x.status === "out" ? 1 : 0.45), 0);
      truthAdj.offense *= clamp(1 - 0.32 * load, 0.7, 1);
      truthAdj.leak *= clamp(1 + 0.16 * load, 1, 1.18);
    }
  }

  // Schedule
  const congested = r() < 0.12;
  const restDays = individual(sport)
    ? Math.floor(r() * 3)
    : congested
      ? sport === "basketball" || sport === "hockey"
        ? Math.floor(r() * 2)
        : 1 + Math.floor(r() * 2)
      : 2 + Math.floor(r() * 6);
  const matchesLast14d = individual(sport) ? null : congested ? (sport === "basketball" || sport === "hockey" ? 7 : 5) : 2 + Math.floor(r() * 3);
  const tight = sport === "basketball" || sport === "hockey" ? 1 : 3;
  if (!individual(sport) && (restDays <= tight || (matchesLast14d ?? 0) >= (sport === "basketball" || sport === "hockey" ? 7 : 5))) {
    truthAdj.offense *= 0.965;
    truthAdj.leak *= 1.03;
  }
  if (sport === "tennis") metrics.load_sets_7d = Math.floor(r() * 14);
  if (sport === "table_tennis") metrics.load_matches_3d = Math.floor(r() * 9);
  if (sport === "badminton") metrics.load_matches_7d = Math.floor(r() * 9);

  const rank = Math.max(1, Math.round((1 - s) * f.league.teams.length + gauss(r) * 2));
  const played = 12 + Math.floor(r() * 9);
  const sample = tier >= 3 ? 5 + Math.floor(r() * 5) : tier === 2 ? 10 + Math.floor(r() * 6) : 14 + Math.floor(r() * 7);
  void opp;
  void isHome;
  void asOf;
  return {
    truthAdj,
    hiddenAbsence,
    side: {
      recent,
      metrics,
      sample,
      rating: null,
      absences,
      restDays,
      matchesLast14d,
      standing: individual(sport) ? null : { position: Math.min(rank, f.league.teams.length), of: f.league.teams.length, points: Math.round(s * 2.1 * played), played },
    },
  };
}

function recentScore(sport: Sport, t: Record<string, number>, s: number, os: number, diff: number, r: () => number, volatile: boolean): [number, number] {
  const vol = volatile ? 1.6 : 1;
  const poisson = (lambda: number) => {
    let k = 0;
    let p = Math.exp(-lambda);
    let c = p;
    const u = r();
    while (u > c && k < 15) {
      k++;
      p *= lambda / k;
      c += p;
    }
    return k;
  };
  const norm = (mu: number, sd: number) => Math.max(0, Math.round(mu + gauss(r) * sd * vol));
  switch (sport) {
    case "football":
      return [poisson(Math.max(0.2, (t.xg_for ?? 1.3) * (1.25 - 0.5 * os) * (volatile ? 0.7 + r() * 0.8 : 1))), poisson(Math.max(0.2, (t.xg_against ?? 1.3) * (0.75 + 0.5 * os)))];
    case "hockey":
      return [poisson((t.xgf60 ?? 3) * (1.2 - 0.4 * os)), poisson((t.xga60 ?? 3) * (0.8 + 0.4 * os))];
    case "baseball": {
      const a = poisson((t.runs_for ?? 4.4) * (1.2 - 0.4 * os));
      let b = poisson((t.runs_against ?? 4.4) * (0.8 + 0.4 * os));
      if (a === b) b += r() < sigmoid(4 * diff) ? -1 : 1;
      return [a, Math.max(0, b)];
    }
    case "basketball": {
      const pace = (t.pace ?? 98) / 100;
      const a = norm((t.ortg ?? 112) * pace * (1.08 - 0.16 * os), 9);
      let b = norm((t.drtg ?? 112) * pace * (0.92 + 0.16 * os), 9);
      if (a === b) b += r() < 0.5 ? 3 : -3;
      return [a, b];
    }
    case "handball":
      return [norm((t.goals_for ?? 28) * (1.1 - 0.2 * os), 3), norm((t.goals_against ?? 28) * (0.9 + 0.2 * os), 3)];
    case "rugby":
      return [norm((t.points_for ?? 25) * (1.15 - 0.3 * os), 8), norm((t.points_against ?? 25) * (0.85 + 0.3 * os), 8)];
    case "cricket": {
      const win = r() < sigmoid(4 * diff);
      const base = 150 + Math.floor(r() * 40);
      return win ? [base, base - 5 - Math.floor(r() * 35)] : [base - 5 - Math.floor(r() * 35), base];
    }
    default: {
      const need = sport === "table_tennis" ? 3 : sport === "volleyball" ? 3 : 2;
      const ps = sigmoid(5 * diff / vol);
      let a = 0;
      let b = 0;
      while (a < need && b < need) {
        if (r() < ps) a++;
        else b++;
      }
      return [a, b];
    }
  }
}

function hidden(f: Fixture, asOf: Date): Hidden {
  const cacheKey = f.event.sourceEventId;
  const hit = hiddenCache.get(cacheKey);
  if (hit) return withAsOf(hit, f, asOf);
  const r = rng(f.seed);
  const sport = f.event.sport;
  const tmH = trueMetrics(sport, f.home, f.league.leagueAvg);
  const tmA = trueMetrics(sport, f.away, f.league.leagueAvg);
  if (sport === "baseball") {
    tmH.sp_fip = 3.1 + 1.9 * r();
    tmA.sp_fip = 3.1 + 1.9 * r();
  }
  const h = sideDossier(f, f.home, f.away, true, r, tmH, asOf);
  const a = sideDossier(f, f.away, f.home, false, r, tmA, asOf);

  const neutral = r() < 0.03;
  const impRoll = r();
  const importance = impRoll < 0.08 ? "low" : impRoll < 0.2 ? "high" : impRoll < 0.95 ? "normal" : "unknown";
  const badWeather = f.league.outdoor && r() < 0.12;
  const weather = f.league.outdoor
    ? badWeather
      ? { condition: pick(r, ["ulewa", "silny wiatr", "śnieg z deszczem"]), windKmh: 30 + r() * 30, precipitationMm: 4 + r() * 12 }
      : { condition: pick(r, ["pogodnie", "pochmurno", "lekkie zachmurzenie"]), windKmh: 5 + r() * 20, precipitationMm: r() * 1.5 }
    : null;

  // Day form (unknown to everyone) and insider information (known to bookmakers only).
  const dayH = Math.exp(gauss(r) * 0.07);
  const dayA = Math.exp(gauss(r) * 0.07);
  const insider = r() < 0.05;
  const strongerHome = (f.home.att + f.home.def) >= (f.away.att + f.away.def);
  const insiderAdj = (isHome: boolean) => (insider && isHome === strongerHome ? { offense: 0.74, leak: 1.12 } : { offense: 1, leak: 1 });
  const weatherMul = badWeather ? 0.92 : 1;
  const motivationMul = (isHome: boolean) => (importance === "low" && isHome === strongerHome ? 0.95 : 1);

  const truthAdj: Adjust = {
    home: {
      offense: h.truthAdj.offense * dayH * insiderAdj(true).offense * weatherMul * motivationMul(true),
      leak: h.truthAdj.leak * insiderAdj(true).leak,
    },
    away: {
      offense: a.truthAdj.offense * dayA * insiderAdj(false).offense * weatherMul * motivationMul(false),
      leak: a.truthAdj.leak * insiderAdj(false).leak,
    },
  };
  const marketAdj: Adjust = {
    home: { offense: h.truthAdj.offense * insiderAdj(true).offense * weatherMul, leak: h.truthAdj.leak * insiderAdj(true).leak },
    away: { offense: a.truthAdj.offense * insiderAdj(false).offense * weatherMul, leak: a.truthAdj.leak * insiderAdj(false).leak },
  };

  const ctx: EventDossier["context"] = {
    neutralVenue: neutral,
    importance,
    stage: importance === "high" ? pick(r, ["walka o awans", "derby", "1/4 finału"]) : importance === "low" ? pick(r, ["mecz bez stawki", "ostatnia kolejka, pozycje ustalone"]) : null,
    surface: f.league.surface,
    bestOf: f.league.bestOf,
    weather,
    leagueAvg: f.league.leagueAvg,
    format: sport === "cricket" ? "T20" : null,
  };

  const truthDossier: EventDossier = {
    sport,
    home: { ...h.side, recent: [], metrics: tmH, sample: 100 },
    away: { ...a.side, recent: [], metrics: tmA, sample: 100 },
    h2h: [],
    lineups: { status: "confirmed", updatedAt: null },
    context: ctx,
    sources: [],
    fetchedAt: "",
  };
  const noisy = (m: Record<string, number>) => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, v * (1 + gauss(r) * 0.04)]));
  const marketDossier: EventDossier = {
    ...truthDossier,
    home: { ...truthDossier.home, metrics: noisy(tmH) },
    away: { ...truthDossier.away, metrics: noisy(tmA) },
  };
  const truth = runModel(truthDossier, truthAdj)!;
  const market = runModel(marketDossier, marketAdj)!;

  // H2H
  let h2h: H2HMatch[] | null = null;
  if (r() > 0.1) {
    h2h = [];
    const n = Math.floor(r() * 7);
    const sh = (f.home.att + f.home.def) / 2;
    const sa = (f.away.att + f.away.def) / 2;
    for (let i = 0; i < n; i++) {
      const yearsAgo = 0.25 + r() * 4.8;
      const ph = sigmoid(4 * (sh - sa) + (gauss(r) * 0.6));
      const draw = ["football", "hockey", "handball"].includes(sport) && r() < 0.24;
      const winner: H2HMatch["winner"] = draw ? "draw" : r() < ph ? "home" : "away";
      const [x, y] = recentScore(sport, tmH, sh, sa, sh - sa, r, false);
      const hs = winner === "draw" ? Math.min(x, y) : winner === "home" ? Math.max(x, y) : Math.min(x, y);
      const as = winner === "draw" ? Math.min(x, y) : winner === "home" ? Math.min(x, y) : Math.max(x, y);
      const sameVenue = r() < 0.5;
      h2h.push({
        date: new Date(new Date(f.event.startTime).getTime() - yearsAgo * 365.25 * 864e5).toISOString().slice(0, 10),
        homeName: sameVenue ? f.home.name : f.away.name,
        homeScore: sameVenue ? hs : as,
        awayScore: sameVenue ? as : hs,
        sameVenue,
        winner: winner === "draw" ? "draw" : winner,
      });
    }
    h2h.sort((p, q) => q.date.localeCompare(p.date));
  }

  const observed: EventDossier = {
    sport,
    home: h.side,
    away: a.side,
    h2h,
    lineups: { status: "predicted", updatedAt: null },
    context: ctx,
    sources: ["demo-stats", "demo-absences", "demo-lineups"],
    fetchedAt: "",
  };
  const out: Hidden = { truth, market, observed };
  hiddenCache.set(cacheKey, out);
  return withAsOf(out, f, asOf);
}

/** Time-dependent parts of the dossier (lineups, freshness) for a given asOf. */
function withAsOf(h: Hidden, f: Fixture, asOf: Date): Hidden {
  const r = rng(f.seed ^ 0x5bd1e995);
  const minutesToStart = (new Date(f.event.startTime).getTime() - asOf.getTime()) / 60000;
  const roll = r();
  const lineupStatus: EventDossier["lineups"]["status"] = individual(f.event.sport)
    ? "confirmed"
    : minutesToStart < 70
      ? roll < 0.65
        ? "confirmed"
        : roll < 0.9
          ? "predicted"
          : "unknown"
      : roll < 0.8
        ? "predicted"
        : roll < 0.92
          ? "unknown"
          : "confirmed";
  const stale = r() < 0.03;
  const fetchedAt = new Date(asOf.getTime() - (stale ? (14 + r() * 16) * 36e5 : (5 + r() * 85) * 60000)).toISOString();
  return {
    ...h,
    observed: { ...h.observed, lineups: { status: lineupStatus, updatedAt: lineupStatus === "unknown" ? null : fetchedAt }, fetchedAt },
  };
}

// ───────────────────────────── Odds ─────────────────────────────
interface Book {
  legs: Array<{ market: Market; selection: Selection; line: number | null }>;
  /** Margin multiplier for this book type. */
  factor: number;
}

function booksFor(sport: Sport, market: ModelOutput): Book[] {
  const mw3 = (): Book => ({ factor: 1, legs: [{ market: "match_winner", selection: "home", line: null }, { market: "match_winner", selection: "draw", line: null }, { market: "match_winner", selection: "away", line: null }] });
  const mw2 = (): Book => ({ factor: 1, legs: [{ market: "match_winner", selection: "home", line: null }, { market: "match_winner", selection: "away", line: null }] });
  const tot = (line: number, factor = 1): Book => ({ factor, legs: [{ market: "total", selection: "over", line }, { market: "total", selection: "under", line }] });
  const hcp = (line: number, factor = 1): Book => ({ factor, legs: [{ market: "handicap", selection: "home", line }, { market: "handicap", selection: "away", line: -line }] });
  const single = (m: Market, s: Selection, factor = 0.8): Book => ({ factor, legs: [{ market: m, selection: s, line: null }] });
  const exp = market.expected[0];
  const half = (x: number) => Math.floor(x) + 0.5;
  switch (sport) {
    case "football":
      return [mw3(), single("double_chance", "home_draw"), single("double_chance", "draw_away"), single("double_chance", "home_away"), { factor: 1, legs: [{ market: "draw_no_bet", selection: "home", line: null }, { market: "draw_no_bet", selection: "away", line: null }] }, tot(1.5), tot(2.5), tot(3.5), tot(4.5, 1.2), { factor: 1, legs: [{ market: "btts", selection: "yes", line: null }, { market: "btts", selection: "no", line: null }] }];
    case "hockey":
      return [mw3(), single("double_chance", "home_draw"), single("double_chance", "draw_away"), tot(4.5), tot(5.5), tot(6.5, 1.2)];
    case "handball":
    case "rugby": {
      const mu = exp.home - exp.away;
      const tt = exp.home + exp.away;
      const sc = sport === "rugby" ? 7 : 3;
      return [mw3(), single("double_chance", "home_draw"), single("double_chance", "draw_away"), hcp(-half(mu)), hcp(-half(mu) + sc), hcp(-half(mu) - sc), tot(half(tt)), tot(half(tt) - sc * 1.5), tot(half(tt) + sc * 1.5)];
    }
    case "basketball": {
      const mu = exp.home - exp.away;
      const tt = exp.home + exp.away;
      return [mw2(), hcp(-half(mu)), hcp(-half(mu) + 6), hcp(-half(mu) - 6), tot(half(tt)), tot(half(tt) - 12), tot(half(tt) + 12)];
    }
    case "baseball":
      return [mw2(), hcp(-1.5), hcp(1.5), tot(7.5), tot(8.5), tot(9.5)];
    case "tennis":
    case "badminton":
      return [mw2(), hcp(-1.5), hcp(1.5), single("win_a_set", "home"), single("win_a_set", "away"), ...(sport === "badminton" ? [tot(2.5)] : [])];
    case "volleyball":
      return [mw2(), hcp(-1.5), hcp(1.5), tot(3.5), tot(4.5, 1.2), single("win_a_set", "home"), single("win_a_set", "away")];
    case "table_tennis":
      return [mw2(), tot(3.5), tot(4.5, 1.2), single("win_a_set", "home"), single("win_a_set", "away")];
    case "cricket":
      return [mw2()];
  }
}

/** Applies margin with the power method's inverse, so de-vigging recovers the view. */
function vig(probs: number[], margin: number): number[] {
  if (probs.length === 1) {
    const p = probs[0];
    // Single quoted selection: price against its complement.
    return vig([p, 1 - p], margin).slice(0, 1);
  }
  let lo = 0.2;
  let hi = 1;
  for (let i = 0; i < 60; i++) {
    const k = (lo + hi) / 2;
    const s = probs.reduce((a, p) => a + Math.pow(p, k), 0);
    if (s > 1 + margin) lo = k;
    else hi = k;
  }
  const k = (lo + hi) / 2;
  return probs.map((p) => 1 / Math.pow(p, k));
}

function quotesFor(f: Fixture, hd: Hidden, asOf: Date): OddsQuoteInput[] {
  const r = rng(f.seed ^ hashString(`odds|${Math.floor(asOf.getTime() / (20 * 60000))}`));
  const rs = rng(f.seed ^ 0x2545f491);
  const out: OddsQuoteInput[] = [];
  const books = booksFor(f.event.sport, hd.market);
  const tier = f.league.tier;
  const coverage = tier === 1 ? 0.93 : tier === 2 ? 0.8 : tier === 3 ? 0.55 : 0.7;
  const staleEvent = rs() < 0.05;
  for (const bm of BOOKMAKERS) {
    if (rs() > coverage) continue;
    const bmNoise = gauss(rs) * 0.035;
    for (const book of books) {
      if (rs() < 0.12) continue; // bookmaker doesn't list this market
      const probs = book.legs.map((l) => {
        const o = hd.market.price(l.market, l.selection, l.line);
        if (!o) return null;
        const cond = o.win / Math.max(1e-6, 1 - o.push);
        return clamp(sigmoid(logit(cond) + bmNoise * (l.selection === "home" || l.selection === "over" || l.selection === "yes" || l.selection === "home_draw" ? 1 : -1)), 0.01, 0.99);
      });
      if (probs.some((p) => p == null)) continue;
      const ps = probs as number[];
      const norm = book.legs.length > 1 ? ps.map((p) => p / ps.reduce((a, b) => a + b, 0)) : ps;
      const prices = vig(norm, BOOK_MARGIN[bm] * book.factor);
      book.legs.forEach((l, i) => {
        const jitter = 1 + gauss(r) * 0.006;
        const price = Math.floor(prices[i] * jitter * 100) / 100;
        if (!(price >= 1.01) || price > 40) return;
        const age = staleEvent ? 45 + rs() * 160 : 0.5 + r() * 13;
        out.push({
          bookmaker: bm,
          market: l.market,
          selection: l.selection,
          line: l.line,
          price,
          available: r() > 0.025,
          lastUpdate: new Date(asOf.getTime() - age * 60000).toISOString(),
        });
      });
    }
  }
  return out;
}

// ───────────────────────────── Results ─────────────────────────────
function sampleResult(f: Fixture, truth: ModelOutput): FinalResult {
  const r = rng(f.seed ^ 0x9e3779b9);
  const sport = f.event.sport;
  const e0 = truth.expected[0];
  const poisson = (lambda: number) => {
    let k = 0;
    let c = poissonPmf(0, lambda);
    const u = r();
    while (u > c && k < 30) {
      k++;
      c += poissonPmf(k, lambda);
    }
    return k;
  };
  switch (sport) {
    case "football": {
      const h = poisson(e0.home);
      const a = poisson(e0.away);
      return { status: "finished", home: h, away: a, detail: {}, label: `${h}:${a}` };
    }
    case "hockey": {
      const h = poisson(e0.home);
      const a = poisson(e0.away);
      let label = `${h}:${a}`;
      if (h === a) label += r() < e0.home / (e0.home + e0.away) ? ` (${h + 1}:${a} po dogr.)` : ` (${h}:${a + 1} po dogr.)`;
      return { status: "finished", home: h, away: a, detail: { afterRegulation: { home: h, away: a } }, label };
    }
    case "baseball": {
      let h = poisson(e0.home);
      let a = poisson(e0.away);
      if (h === a) {
        if (r() < e0.home / (e0.home + e0.away)) h++;
        else a++;
      }
      return { status: "finished", home: h, away: a, detail: {}, label: `${h}:${a}` };
    }
    case "basketball":
    case "handball":
    case "rugby": {
      const sd = sport === "basketball" ? [12.2, 17.5] : sport === "handball" ? [5.4, 7.5] : [13.5, 15];
      const m = e0.home - e0.away + gauss(r) * sd[0];
      const t = e0.home + e0.away + gauss(r) * sd[1] * 0.8;
      let h = Math.max(0, Math.round((t + m) / 2));
      let a = Math.max(0, Math.round((t - m) / 2));
      if (sport === "basketball" && h === a) {
        if (r() < 0.5) h += 3;
        else a += 3;
      }
      return { status: "finished", home: h, away: a, detail: {}, label: `${h}:${a}` };
    }
    case "cricket": {
      const win = r() < e0.home;
      const base = 150 + Math.floor(r() * 45);
      const loser = base - 4 - Math.floor(r() * 40);
      return { status: "finished", home: win ? 1 : 0, away: win ? 0 : 1, detail: {}, label: win ? `${base} vs ${loser}` : `${loser} vs ${base}` };
    }
    default: {
      const setP = truth.expected[1]?.home ?? 0.5;
      const need = sport === "volleyball" ? 3 : (f.league.bestOf ?? 3) === 5 ? 3 : 2;
      let h = 0;
      let a = 0;
      const sets: Array<{ home: number; away: number }> = [];
      while (h < need && a < need) {
        const homeWins = r() < setP;
        const target = sport === "volleyball" ? (h + a === 4 ? 15 : 25) : sport === "badminton" ? 21 : sport === "table_tennis" ? 11 : 6;
        const loserPts = sport === "tennis" ? Math.floor(r() * 5) : Math.max(0, target - 2 - Math.floor(r() * (target * 0.45)));
        if (homeWins) {
          h++;
          sets.push({ home: target, away: loserPts });
        } else {
          a++;
          sets.push({ home: loserPts, away: target });
        }
      }
      return { status: "finished", home: h, away: a, detail: { sets }, label: `${h}:${a} (${sets.map((s) => `${s.home}-${s.away}`).join(", ")})` };
    }
  }
}

// ───────────────────────────── Providers ─────────────────────────────
const info = {
  id: SOURCE,
  name: "EDGE DEMO (dane syntetyczne)",
  sports: ["football", "basketball", "tennis", "volleyball", "hockey", "handball", "baseball", "rugby", "cricket", "table_tennis", "badminton"] as Sport[],
  configured: true,
  demo: true,
  docsUrl: "",
  pricing: "—",
  limits: "Brak",
  notes: "Fikcyjne ligi, drużyny i kursy generowane deterministycznie. Nie są rekomendacjami.",
};

export const demoCalendar: CalendarProvider = {
  info: { ...info, kind: ["calendar"] },
  async fetchEvents(date, sports, asOf) {
    return demoFixtures(date)
      .filter((f) => sports.includes(f.event.sport))
      .map((f) => ({ ...f.event, status: statusAt(f, asOf) }));
  },
};

export const demoOdds: OddsProvider = {
  info: { ...info, kind: ["odds"], bookmakers: [...BOOKMAKERS] },
  async fetchOdds(date, sports, asOf) {
    return demoFixtures(date)
      .filter((f) => sports.includes(f.event.sport) && statusAt(f, asOf) === "scheduled")
      .map((f) => {
        const hd = hidden(f, asOf);
        return {
          source: SOURCE,
          sourceEventId: f.event.sourceEventId,
          sport: f.event.sport,
          league: f.event.competition.name,
          home: f.event.home.name,
          away: f.event.away.name,
          startTime: f.event.startTime,
          quotes: quotesFor(f, hd, asOf),
        } satisfies OddsEvent;
      });
  },
  async fetchEventOdds(sourceEventId, asOf) {
    const f = findFixture(sourceEventId);
    if (!f) return null;
    const hd = hidden(f, asOf);
    return {
      source: SOURCE,
      sourceEventId,
      sport: f.event.sport,
      league: f.event.competition.name,
      home: f.event.home.name,
      away: f.event.away.name,
      startTime: f.event.startTime,
      quotes: statusAt(f, asOf) === "scheduled" ? quotesFor(f, hd, asOf) : [],
    };
  },
};

export const demoStats: StatsProvider = {
  info: { ...info, kind: ["stats", "lineups"] },
  async fetchDossier(event, asOf) {
    const f = findFixture(event.sourceEventId);
    if (!f) return null;
    return hidden(f, asOf).observed;
  },
};

export const demoResults: ResultsProvider = {
  info: { ...info, kind: ["results"] },
  async fetchResult(event, asOf) {
    const f = findFixture(event.sourceEventId);
    if (!f) return null;
    const st = statusAt(f, asOf);
    if (st !== "finished") return { status: st, home: 0, away: 0, detail: {}, label: st === "live" ? "w trakcie" : "przed startem" };
    return sampleResult(f, hidden(f, asOf).truth);
  },
};
