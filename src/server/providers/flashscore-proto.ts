import type { Sport } from "@/lib/domain";
import type { FinalResult } from "./types";

/**
 * Flashscore's own data protocol, as used by flashscore.com and documented by
 * github.com/omkarcloud/flashscore-scraper (MIT). Feeds are plain text:
 * records split on "~", pairs on "¬", key/value on "÷". Everything in this file
 * is pure (no network) so the parsers can be tested on captured bodies.
 */

export const FS_SPORT: Partial<Record<Sport, number>> = {
  football: 1,
  tennis: 2,
  basketball: 3,
  hockey: 4,
  baseball: 6,
  handball: 7,
  rugby: 8,
  volleyball: 12,
  cricket: 13,
  badminton: 21,
  table_tennis: 25,
};

export type FsRecord = Record<string, string>;

/** Repeated keys inside one record keep the first value (as the site does). */
export function parseRecords(text: string): FsRecord[] {
  const out: FsRecord[] = [];
  for (const chunk of (text ?? "").split("~")) {
    const rec: FsRecord = {};
    for (const pair of chunk.split("¬")) {
      const i = pair.indexOf("÷");
      if (i <= 0) continue;
      const k = pair.slice(0, i);
      if (!(k in rec)) rec[k] = pair.slice(i + 1);
    }
    if (Object.keys(rec).length) out.push(rec);
  }
  return out;
}

/** Bodies that mean "no data for this tab" rather than an error. */
export const isEmptyBody = (t: string) => t === "" || t === "0" || t.startsWith("A1÷¬~") && t.length < 8;

const int = (v: string | undefined) => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const ts = (v: string | undefined) => {
  const n = int(v);
  return n ? new Date(n * 1000).toISOString() : null;
};

// ───────────────────────────── day list ─────────────────────────────

export interface FsMatch {
  id: string;
  startTime: string;
  /** 1 scheduled, 2 live, 3 finished. */
  status: "scheduled" | "live" | "finished" | "other";
  home: { id: string | null; name: string };
  away: { id: string | null; name: string };
  homeScore: number | null;
  awayScore: number | null;
  competition: {
    /** "ENGLAND: Premier League", "ATP - SINGLES: Davis Cup (World)". */
    display: string;
    name: string;
    country: string | null;
    id: string | null;
    stageId: string | null;
  };
}

function competitionOf(h: FsRecord | null): FsMatch["competition"] {
  const display = h?.ZA ?? "";
  const country = h?.ZY ?? null;
  const i = display.indexOf(":");
  return {
    display,
    name: i >= 0 ? display.slice(i + 1).trim() : display,
    country,
    id: h?.ZE ?? null,
    stageId: h?.ZC ?? null,
  };
}

const STATUS: Record<string, FsMatch["status"]> = { "1": "scheduled", "2": "live", "3": "finished" };

/** `f_<sport>_<day>_<tz>_en_1` → matches, each with its competition header. */
export function parseDayList(text: string): FsMatch[] {
  let header: FsRecord | null = null;
  const out: FsMatch[] = [];
  for (const r of parseRecords(text)) {
    if (r.ZA) {
      header = r;
      continue;
    }
    if (!r.AA || !r.AD || !r.AE || !r.AF) continue; // leaderboard rows and malformed rows carry no pair
    const start = ts(r.AD);
    if (!start) continue;
    out.push({
      id: r.AA,
      startTime: start,
      status: STATUS[r.AB] ?? "other",
      home: { id: r.PX || null, name: (r.FH || r.AE).trim() },
      away: { id: r.PY || null, name: (r.FK || r.AF).trim() },
      homeScore: int(r.AG),
      awayScore: int(r.AH),
      competition: competitionOf(header),
    });
  }
  return out;
}

// ───────────────────────────── H2H + recent form ─────────────────────────────

export interface FsPastMatch {
  id: string;
  date: string;
  competition: string | null;
  homeId: string | null;
  awayId: string | null;
  homeName: string;
  awayName: string;
  homeScore: number;
  awayScore: number;
}

export interface FsH2H {
  /** "Last matches: <home team>" of the Overall tab, newest first. */
  homeRecent: FsPastMatch[];
  awayRecent: FsPastMatch[];
  /** "Head-to-head matches" of the Overall tab. */
  meetings: FsPastMatch[];
}

/**
 * `df_hh_1_<id>`: tabs (KA: Overall, Home, Away) each holding sections (KB).
 * Only the Overall tab is used; its sections come in a fixed order — home
 * side's last matches, away side's last matches, head-to-head.
 */
export function parseH2H(text: string): FsH2H {
  const sections: Array<{ name: string; rows: FsPastMatch[] }> = [];
  let tab = 0;
  for (const r of parseRecords(text)) {
    if (r.KA !== undefined) {
      tab++;
      continue;
    }
    if (tab > 1) break;
    if (r.KB !== undefined) {
      sections.push({ name: r.KB, rows: [] });
      continue;
    }
    if (!r.KP || !sections.length) continue;
    const hs = int(r.KU);
    const as = int(r.KT);
    const date = ts(r.KC);
    if (hs == null || as == null || !date) continue; // unplayed / abandoned
    sections[sections.length - 1].rows.push({
      id: r.KP,
      date,
      competition: r.KF || null,
      homeId: r.UQ || null,
      awayId: r.UO || null,
      homeName: (r.FH || r.KJ || "").replace(/^\*/, "").trim(),
      awayName: (r.FK || r.KK || "").replace(/^\*/, "").trim(),
      homeScore: hs,
      awayScore: as,
    });
  }
  const last = sections.filter((s) => /^last matches/i.test(s.name));
  const h2h = sections.find((s) => /head-to-head/i.test(s.name));
  return { homeRecent: last[0]?.rows ?? [], awayRecent: last[1]?.rows ?? [], meetings: h2h?.rows ?? [] };
}

// ───────────────────────────── standings ─────────────────────────────

export interface FsStanding {
  teamId: string | null;
  team: string;
  rank: number | null;
  played: number;
  points: number | null;
  scored: number | null;
  conceded: number | null;
}

/** `df_to_1_<id>_1` (overall table). Several groups may be concatenated. */
export function parseStandings(text: string): FsStanding[] {
  const out: FsStanding[] = [];
  for (const r of parseRecords(text)) {
    if (!r.TN || r.TM === undefined) continue;
    const played = int(r.TM);
    if (played == null) continue;
    const [gf, ga] = (r.TG ?? "").split(":").map((x) => int(x));
    out.push({
      teamId: r.TI || null,
      team: r.TN,
      rank: int(r.TR),
      played,
      points: int(r.TP),
      scored: gf ?? null,
      conceded: ga ?? null,
    });
  }
  return out;
}

// ───────────────────────────── per-match statistics ─────────────────────────────

export interface FsStat {
  name: string;
  home: number | null;
  away: number | null;
}

/** "81% (281/346)" → 0.812 (from the counts); "38%" → 0.38; "2.57" → 2.57. */
export function statValue(s: string | undefined): number | null {
  if (s == null) return null;
  const t = s.trim();
  const frac = t.match(/\((\d+)\/(\d+)\)/);
  if (frac && Number(frac[2]) > 0) return Number(frac[1]) / Number(frac[2]);
  const pct = t.match(/^(-?\d+(?:\.\d+)?)%$/);
  if (pct) return Number(pct[1]) / 100;
  const n = Number(t);
  return t !== "" && Number.isFinite(n) ? n : null;
}

/** `df_st_1_<id>`: only the first period ("Match") — later ones are halves/sets. */
export function parseMatchStats(text: string): FsStat[] {
  const out: FsStat[] = [];
  let periods = 0;
  for (const r of parseRecords(text)) {
    if (r.SE !== undefined) {
      periods++;
      if (periods > 1) break;
      continue;
    }
    if (!r.SG) continue;
    if (out.some((x) => x.name === r.SG)) continue; // "Top stats" repeats rows of later groups
    out.push({ name: r.SG, home: statValue(r.SH), away: statValue(r.SI) });
  }
  return out;
}

/**
 * Per-match statistic → EDGE metric key, per sport. `side: "own"` reads the
 * team's own column, `"opp"` the opponent's (e.g. xG against).
 */
export const STAT_MAP: Partial<Record<Sport, Array<{ stat: string; key: string; side: "own" | "opp" }>>> = {
  football: [
    { stat: "Expected goals (xG)", key: "xg_for", side: "own" },
    { stat: "Expected goals (xG)", key: "xg_against", side: "opp" },
    { stat: "Total shots", key: "shots", side: "own" },
    { stat: "Shots on target", key: "shots_on_target", side: "own" },
    { stat: "Big chances", key: "big_chances", side: "own" },
  ],
  tennis: [
    { stat: "Service Points Won", key: "serve_points_won", side: "own" },
    { stat: "Return Points Won", key: "return_points_won", side: "own" },
    { stat: "1st serve percentage", key: "first_serve_in", side: "own" },
    { stat: "1st serve points won", key: "first_serve_won", side: "own" },
    { stat: "2nd serve points won", key: "second_serve_won", side: "own" },
    { stat: "Service games won", key: "hold_pct", side: "own" },
    { stat: "Return games won", key: "break_pct", side: "own" },
    { stat: "Aces", key: "aces", side: "own" },
    { stat: "Double Faults", key: "double_faults", side: "own" },
  ],
  hockey: [
    { stat: "Saves PCT", key: "sv_pct", side: "own" },
    { stat: "Power-play PCT", key: "pp_pct", side: "own" },
    { stat: "Pen. Killing PCT", key: "pk_pct", side: "own" },
  ],
  rugby: [{ stat: "Tries", key: "tries_for", side: "own" }],
};

export function metricsFromStats(sport: Sport, stats: FsStat[], teamIsHome: boolean): Record<string, number> {
  const out: Record<string, number> = {};
  for (const m of STAT_MAP[sport] ?? []) {
    const s = stats.find((x) => x.name === m.stat);
    if (!s) continue;
    const own = teamIsHome ? s.home : s.away;
    const opp = teamIsHome ? s.away : s.home;
    const v = m.side === "own" ? own : opp;
    if (v != null && Number.isFinite(v)) out[m.key] = v;
  }
  return out;
}

/** `df_sur_1_<id>`: per-period score pairs (sets, games, quarters, periods) in order. */
export function parsePeriodScores(text: string): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const r of parseRecords(text)) {
    for (const k of Object.keys(r)) {
      // Pairs are BA/BB, BC/BD, BE/BF…: an even letter for home, the next one for away.
      const m = k.match(/^B([A-Z])$/);
      if (!m) continue;
      const i = m[1].charCodeAt(0) - 65;
      if (i % 2) continue;
      const h = Number(r[k]);
      const a = Number(r[`B${String.fromCharCode(66 + i)}`]);
      if (Number.isFinite(h) && Number.isFinite(a)) out.push([h, a]);
    }
  }
  return out;
}

/** Sports whose Betclic markets settle on regulation time, and how many periods that is. */
const REGULATION_PERIODS: Partial<Record<Sport, number>> = { football: 2, handball: 2, rugby: 2, hockey: 3 };

/**
 * Final result from `dc_1_<id>` (DA: 1 scheduled, 2 live, 3 over; DB: stage code;
 * DE/DF: final score) and, when the match needed more than regulation, the
 * per-period scores. Anything not understood returns null: the pick then stays
 * pending instead of being graded on a guess.
 */
export function parseFinalResult(sport: Sport, core: string, periods: Array<[number, number]>, swapped: boolean): FinalResult | null {
  const r = parseRecords(core)[0];
  if (!r?.DA) return null;
  const out = (status: FinalResult["status"], h = 0, a = 0, detail: FinalResult["detail"] = {}, note = ""): FinalResult => {
    const [home, away] = swapped ? [a, h] : [h, a];
    return { status, home, away, detail, label: status === "finished" ? `${home}:${away}${note}` : note };
  };
  if (r.DA === "1") return r.DB === "4" ? out("postponed", 0, 0, {}, "przełożony") : out("scheduled");
  if (r.DA === "2") return out("live");
  if (r.DA !== "3") return null;
  if (r.DB === "4") return out("postponed", 0, 0, {}, "przełożony");
  // Cancelled, walkover, abandoned, awarded: no result played out on the pitch.
  if (["5", "9", "37", "54"].includes(r.DB)) return out("cancelled", 0, 0, {}, "nierozegrany");
  const h = int(r.DE);
  const a = int(r.DF);
  if (h == null || a == null) return null;
  if (r.DB === "8") return out("finished", h, a, { retired: true }, " (krecz)");
  if (!["3", "10", "11"].includes(r.DB)) return null;
  const n = REGULATION_PERIODS[sport];
  if (!n || (r.DB === "3" && sport !== "hockey")) return out("finished", h, a);
  if (periods.length < n) return r.DB === "3" ? out("finished", h, a) : null;
  const rh = periods.slice(0, n).reduce((s, p) => s + p[0], 0);
  const ra = periods.slice(0, n).reduce((s, p) => s + p[1], 0);
  const fin = swapped ? `${a}:${h}` : `${h}:${a}`;
  return out("finished", rh, ra, { afterRegulation: swapped ? { home: ra, away: rh } : { home: rh, away: ra } }, r.DB === "3" ? "" : ` (${fin} po dogr.)`);
}

/**
 * Shot-based expected goals where the provider publishes shots but no xG:
 * least squares on 314 Flashscore team-matches that carry both (Dec 2026,
 * many leagues; R² 0.62). Off target includes blocked shots.
 */
export const XG_PER_SHOT_OFF = 0.058;
export const XG_PER_SHOT_ON = 0.196;
/** Goals per shot on goal in hockey, empty-net goals excluded (98 Flashscore matches, Dec 2026). */
export const HOCKEY_SH_PCT = 0.103;

/** Sports whose model input is the share of rally points, read from per-set scores. */
export const PERIOD_POINT_SPORTS: Sport[] = ["volleyball", "table_tennis", "badminton"];
/** Sports whose model inputs are computed from the box score (not read as-is). */
export const BOX_SCORE_SPORTS: Sport[] = ["basketball", "football", "hockey"];

/**
 * Model inputs derived from one match's box score and set scores — the
 * arithmetic standard for each sport, from the numbers the provider published:
 *   football   — xG from shots, only when the provider has no xG (flagged xg_estimated)
 *   basketball — possessions (FGA − OREB + TOV + 0.44·FTA), pace, ORtg, DRtg, eFG%, TS%, TOV%
 *   hockey     — xG from shots on goal × league shooting %, GSAx = xGA − goals allowed
 *   volleyball, table tennis, badminton — share of rally points won
 */
export function derivedMetrics(
  sport: Sport,
  stats: FsStat[],
  periods: Array<[number, number]>,
  teamIsHome: boolean,
  scored: number,
  conceded: number,
): Record<string, number> {
  const out: Record<string, number> = {};
  const pick = (name: string): [number, number] | null => {
    const s = stats.find((x) => x.name === name);
    if (!s || s.home == null || s.away == null) return null;
    return teamIsHome ? [s.home, s.away] : [s.away, s.home];
  };
  if (sport === "football" && !pick("Expected goals (xG)")) {
    const shots = pick("Total shots");
    const on = pick("Shots on target");
    if (shots && on && shots[0] >= on[0] && shots[1] >= on[1]) {
      out.xg_for = XG_PER_SHOT_OFF * (shots[0] - on[0]) + XG_PER_SHOT_ON * on[0];
      out.xg_against = XG_PER_SHOT_OFF * (shots[1] - on[1]) + XG_PER_SHOT_ON * on[1];
      out.xg_estimated = 1;
    }
  }
  if (sport === "basketball") {
    const fga = pick("Field goals attempts");
    const oreb = pick("Offensive rebounds");
    const tov = pick("Turnovers");
    const fta = pick("Free throws attempts");
    if (fga && oreb && tov && fta) {
      const poss = (i: 0 | 1) => fga[i] - oreb[i] + tov[i] + 0.44 * fta[i];
      const p = (poss(0) + poss(1)) / 2;
      if (p > 40 && p < 130) {
        out.pace = p;
        out.ortg = (100 * scored) / p;
        out.drtg = (100 * conceded) / p;
        out.net_rtg = out.ortg - out.drtg;
        out.tov_pct = tov[0] / poss(0);
        out.ts = scored / (2 * (fga[0] + 0.44 * fta[0]));
        const fgm = pick("Field goals made");
        const tpm = pick("3-point field goals made");
        if (fgm && tpm && fga[0] > 0) out.efg = (fgm[0] + 0.5 * tpm[0]) / fga[0];
        const p2 = pick("2-point field goals %");
        const p3 = pick("3-point field goals %");
        if (p2) out.fg2_pct = p2[0];
        if (p3) out.fg3_pct = p3[0];
      }
    }
  }
  if (sport === "hockey") {
    const sog = pick("Shots on Goal");
    if (sog && sog[0] > 5 && sog[1] > 5) {
      const en = pick("Empty Net Goals");
      out.xgf60 = sog[0] * HOCKEY_SH_PCT;
      out.xga60 = sog[1] * HOCKEY_SH_PCT;
      out.gsax60 = out.xga60 - Math.max(0, conceded - (en ? en[1] : 0));
      out.xg_estimated = 1;
    }
  }
  if (PERIOD_POINT_SPORTS.includes(sport) && periods.length) {
    let own = 0;
    let all = 0;
    for (const [h, a] of periods) {
      own += teamIsHome ? h : a;
      all += h + a;
    }
    if (all >= 20) out.points_won_pct = own / all;
  }
  return out;
}

// ───────────────────────────── time ─────────────────────────────

/** Whole-hour UTC offset of Europe/Warsaw on a given date (1 in winter, 2 in summer). */
export function warsawOffsetHours(date: string): number {
  const d = new Date(`${date}T12:00:00Z`);
  const local = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Warsaw", hour: "2-digit", hourCycle: "h23" }).format(d);
  return Number(local) - 12;
}

/** Flashscore's list feed takes a day offset from "today" (±7). */
export function dayOffset(date: string, today: string): number {
  return Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 864e5);
}
