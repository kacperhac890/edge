import type { Market, Selection, Sport } from "@/lib/domain";
import { SPORT_METRICS } from "@/lib/metrics";
import type { EventDossier, SideDossier } from "../providers/types";
import {
  clamp,
  logit,
  normCdf,
  rallyGame,
  scoreMatrix,
  sigmoid,
  sumMatrix,
  tennisSet,
  weightedMean,
} from "./math";

/**
 * Sport models: statistics in, outcome probabilities out. Each discipline has
 * its own generative model; none of them looks at bookmaker prices (the market
 * is blended in later, in selection.ts, so the two stay independent).
 */

export interface Outcome {
  /** Probability the bet wins outright. */
  win: number;
  /** Probability the stake is returned (integer lines, draw-no-bet). */
  push: number;
}

/** Context multipliers produced by context.ts (1 = neutral). */
export interface SideAdjust {
  offense: number;
  /** >1 = concedes more than the numbers suggest. */
  leak: number;
}
export interface Adjust {
  home: SideAdjust;
  away: SideAdjust;
}

export interface ModelOutput {
  /** Exact pricing for any market/selection/line the model supports. */
  price(market: Market, selection: Selection, line: number | null): Outcome | null;
  /** Human-readable model internals for the analysis view. */
  expected: Array<{ label: string; home: number; away: number; fmt: "dec2" | "dec1" | "pct" }>;
  /** Fraction of the model's required inputs that were present (0..1). */
  coverage: number;
  method: string;
  /**
   * full    = the discipline's model on advanced statistics (xG, ratings, serve/return…)
   * results = fallback on results only (goals/points/sets for and against, opponent-adjusted);
   *           weaker, so it enters data quality with a lower coverage weight.
   */
  tier?: "full" | "results";
}

/** Coverage weight of a results-only model: it is real data, but a much thinner picture. */
const RESULTS_COVERAGE = 0.55;

const NEUTRAL: Adjust = { home: { offense: 1, leak: 1 }, away: { offense: 1, leak: 1 } };

/** Model inputs: season numbers blended with opponent-adjusted recent form. */
export function blendedMetric(side: SideDossier, sport: Sport, key: string): number | null {
  const season = side.metrics[key];
  const def = SPORT_METRICS[sport].find((d) => d.key === key);
  const recentVals: number[] = [];
  const weights: number[] = [];
  side.recent.forEach((r, i) => {
    const v = r.metrics?.[key];
    if (v == null) return;
    const s = r.opponentStrength ?? 0.5;
    // Producing against a strong opponent is worth more; conceding to one, less damning.
    const adj = def?.better === "low" ? v * (1 - 0.35 * (s - 0.5)) : v * (1 + 0.35 * (s - 0.5));
    recentVals.push(adj);
    weights.push(Math.pow(0.88, i)); // recency decay
  });
  const recent = recentVals.length >= 3 ? weightedMean(recentVals, weights) : null;
  if (season == null && recent == null) return null;
  if (season == null) return recent;
  if (recent == null) return season;
  const seasonWeight = clamp(side.sample / (side.sample + 8), 0.45, 0.8);
  return season * seasonWeight + recent * (1 - seasonWeight);
}

function inputs(d: EventDossier, keys: string[]) {
  const h: Record<string, number> = {};
  const a: Record<string, number> = {};
  let present = 0;
  for (const k of keys) {
    const hv = blendedMetric(d.home, d.sport, k);
    const av = blendedMetric(d.away, d.sport, k);
    if (hv != null) {
      h[k] = hv;
      present++;
    }
    if (av != null) {
      a[k] = av;
      present++;
    }
  }
  return { h, a, coverage: present / (keys.length * 2) };
}

/** Over/under and handicap from a discrete joint distribution. */
function discreteLines(
  joint: (pred: (h: number, a: number) => boolean) => number,
): (market: Market, selection: Selection, line: number | null) => Outcome | null {
  return (market, selection, line) => {
    if (line == null) return null;
    if (market === "total") {
      const isInt = Number.isInteger(line);
      const over = joint((h, a) => h + a > line);
      const push = isInt ? joint((h, a) => h + a === line) : 0;
      return selection === "over" ? { win: over, push } : { win: 1 - over - push, push };
    }
    if (market === "handicap") {
      const isInt = Number.isInteger(line);
      if (selection === "home") {
        return {
          win: joint((h, a) => h + line > a),
          push: isInt ? joint((h, a) => h + line === a) : 0,
        };
      }
      if (selection === "away") {
        return {
          win: joint((h, a) => a + line > h),
          push: isInt ? joint((h, a) => a + line === h) : 0,
        };
      }
    }
    return null;
  };
}

function threeWay(pH: number, pD: number, pA: number, market: Market, selection: Selection): Outcome | null {
  if (market === "match_winner") {
    if (selection === "home") return { win: pH, push: 0 };
    if (selection === "draw") return { win: pD, push: 0 };
    if (selection === "away") return { win: pA, push: 0 };
  }
  if (market === "double_chance") {
    if (selection === "home_draw") return { win: pH + pD, push: 0 };
    if (selection === "draw_away") return { win: pD + pA, push: 0 };
    if (selection === "home_away") return { win: pH + pA, push: 0 };
  }
  if (market === "draw_no_bet") {
    if (selection === "home") return { win: pH, push: pD };
    if (selection === "away") return { win: pA, push: pD };
  }
  return null;
}

/** Whether any recent match fed the model xG estimated from shots (provider had no xG). */
const xgEstimated = (d: EventDossier) => [...d.home.recent, ...d.away.recent].some((r) => r.metrics?.xg_estimated);
/** Estimated xG explains ~62% of measured xG: a real but thinner input. */
const ESTIMATED_COVERAGE = 0.85;

// ─────────────────────────────── Football ───────────────────────────────
function football(d: EventDossier, adj: Adjust): ModelOutput | null {
  const inp = inputs(d, ["xg_for", "xg_against"]);
  const { h, a } = inp;
  if (inp.coverage < 1) return null;
  const est = xgEstimated(d);
  const coverage = est ? ESTIMATED_COVERAGE : inp.coverage;
  const avg = d.context.leagueAvg ?? 1.35;
  const hfa = d.context.neutralVenue ? 1 : 1.1;
  const lh = clamp(((h.xg_for / avg) * (a.xg_against / avg) * avg * hfa) * adj.home.offense * adj.away.leak, 0.15, 5);
  const la = clamp(((a.xg_for / avg) * (h.xg_against / avg) * avg / (hfa === 1 ? 1 : 1.04)) * adj.away.offense * adj.home.leak, 0.15, 5);
  const m = scoreMatrix(lh, la, 10, -0.06);
  const joint = (p: (x: number, y: number) => boolean) => sumMatrix(m, p);
  const pH = joint((x, y) => x > y);
  const pD = joint((x, y) => x === y);
  const pA = 1 - pH - pD;
  const lines = discreteLines(joint);
  return {
    coverage,
    method: est
      ? "Poisson (Dixon–Coles) na xG/xGA ważonych siłą rywali — xG szacowane ze strzałów (celne i niecelne), gdzie dostawca nie publikuje xG"
      : "Poisson (Dixon–Coles) na xG/xGA ważonych siłą rywali",
    expected: [
      { label: "Oczekiwane gole", home: lh, away: la, fmt: "dec2" },
      { label: "Szansa wygranej (model)", home: pH, away: pA, fmt: "pct" },
    ],
    price(market, selection, line) {
      if (market === "btts") {
        const yes = joint((x, y) => x > 0 && y > 0);
        return selection === "yes" ? { win: yes, push: 0 } : { win: 1 - yes, push: 0 };
      }
      return threeWay(pH, pD, pA, market, selection) ?? lines(market, selection, line);
    },
  };
}

// ─────────────────────────────── Basketball ─────────────────────────────
function basketball(d: EventDossier, adj: Adjust): ModelOutput | null {
  const { h, a, coverage } = inputs(d, ["ortg", "drtg", "pace"]);
  if (coverage < 1) return null;
  const pace = (h.pace + a.pace) / 2;
  const hca = d.context.neutralVenue ? 0 : 2.6;
  const ph = (pace * ((h.ortg * adj.home.offense + a.drtg * adj.away.leak) / 2)) / 100 + hca / 2;
  const pa = (pace * ((a.ortg * adj.away.offense + h.drtg * adj.home.leak) / 2)) / 100 - hca / 2;
  const mu = ph - pa;
  const sdMargin = 12.2;
  const muTotal = ph + pa;
  const sdTotal = 17.5;
  const pHome = 1 - normCdf(0, mu, sdMargin);
  return {
    coverage,
    method: "Rozkład normalny marginesu z ORtg/DRtg i tempa (pace)",
    expected: [
      { label: "Oczekiwane punkty", home: ph, away: pa, fmt: "dec1" },
      { label: "Szansa wygranej (model)", home: pHome, away: 1 - pHome, fmt: "pct" },
    ],
    price(market, selection, line) {
      if (market === "match_winner") {
        if (selection === "home") return { win: pHome, push: 0 };
        if (selection === "away") return { win: 1 - pHome, push: 0 };
        return null;
      }
      if (market === "handicap" && line != null) {
        const m = selection === "home" ? mu : -mu;
        return { win: 1 - normCdf(-line, m, sdMargin), push: 0 };
      }
      if (market === "total" && line != null) {
        const over = 1 - normCdf(line, muTotal, sdTotal);
        return selection === "over" ? { win: over, push: 0 } : { win: 1 - over, push: 0 };
      }
      return null;
    },
  };
}

// ─────────────────────────── Set-based helpers ──────────────────────────
/** Final set-score distribution for best-of-n with iid set probability s. */
function setScores(s: number, n: 3 | 5 | 7, decider?: number) {
  const need = (n + 1) / 2;
  const dist: Array<{ h: number; a: number; p: number }> = [];
  const rec = (hs: number, as: number, p: number) => {
    if (hs === need || as === need) {
      dist.push({ h: hs, a: as, p });
      return;
    }
    const ps = decider != null && hs === need - 1 && as === need - 1 ? decider : s;
    rec(hs + 1, as, p * ps);
    rec(hs, as + 1, p * (1 - ps));
  };
  rec(0, 0, 1);
  return dist;
}

function setMarkets(dist: Array<{ h: number; a: number; p: number }>) {
  const joint = (pred: (h: number, a: number) => boolean) =>
    dist.reduce((acc, x) => acc + (pred(x.h, x.a) ? x.p : 0), 0);
  const pHome = joint((h, a) => h > a);
  const lines = discreteLines(joint);
  return {
    pHome,
    price(market: Market, selection: Selection, line: number | null): Outcome | null {
      if (market === "match_winner") {
        if (selection === "home") return { win: pHome, push: 0 };
        if (selection === "away") return { win: 1 - pHome, push: 0 };
        return null;
      }
      if (market === "win_a_set") {
        if (selection === "home") return { win: joint((h) => h > 0), push: 0 };
        if (selection === "away") return { win: joint((_, a) => a > 0), push: 0 };
        return null;
      }
      return lines(market, selection, line);
    },
  };
}

// ─────────────────────────────── Tennis ────────────────────────────────
function tennis(d: EventDossier, adj: Adjust): ModelOutput | null {
  const { h, a, coverage } = inputs(d, ["serve_points_won", "return_points_won"]);
  if (coverage < 1) return null;
  const tourReturn = 0.36;
  // Barnett–Clarke: serve vs opponent's return relative to tour average.
  const fatigueShift = (adj.home.offense - adj.away.offense) * 0.02;
  const pa = clamp(h.serve_points_won - (a.return_points_won - tourReturn) + fatigueShift, 0.4, 0.85);
  const pb = clamp(a.serve_points_won - (h.return_points_won - tourReturn) - fatigueShift, 0.4, 0.85);
  const s = tennisSet(pa, pb);
  const n = d.context.bestOf ?? 3;
  const sm = setMarkets(setScores(s, n === 7 ? 5 : n));
  return {
    coverage,
    method: "Łańcuch Markowa punkt→gem→set→mecz (serwis/return na nawierzchni)",
    expected: [
      { label: "Punkty wygrane przy serwisie (model)", home: pa, away: pb, fmt: "pct" },
      { label: "Szansa wygrania seta", home: s, away: 1 - s, fmt: "pct" },
      { label: "Szansa wygranej (model)", home: sm.pHome, away: 1 - sm.pHome, fmt: "pct" },
    ],
    price: (market, selection, line) => (market === "total" ? null : sm.price(market, selection, line)),
  };
}

// ─────────────────────────────── Volleyball ────────────────────────────
function volleyball(d: EventDossier, adj: Adjust): ModelOutput | null {
  const { h, a, coverage } = inputs(d, ["points_won_pct"]);
  if (coverage < 1) return null;
  const hfa = d.context.neutralVenue ? 0 : 0.006;
  const edge = (adj.home.offense - adj.away.offense) * 0.02;
  const p = clamp(0.5 + (h.points_won_pct - a.points_won_pct) / 2 + hfa + edge, 0.3, 0.7);
  const s = rallyGame(p, 25);
  const s5 = rallyGame(p, 15);
  const sm = setMarkets(setScores(s, 5, s5));
  return {
    coverage,
    method: "Model wymian (rally-point) → set do 25/15 → best of 5",
    expected: [
      { label: "Szansa wygrania wymiany", home: p, away: 1 - p, fmt: "pct" },
      { label: "Szansa wygrania seta", home: s, away: 1 - s, fmt: "pct" },
      { label: "Szansa wygranej (model)", home: sm.pHome, away: 1 - sm.pHome, fmt: "pct" },
    ],
    price: sm.price,
  };
}

function racket(target: number, cap: number | undefined, defaultBestOf: 3 | 5 | 7, label: string) {
  return (d: EventDossier, adj: Adjust): ModelOutput | null => {
    const { h, a, coverage } = inputs(d, ["points_won_pct"]);
    if (coverage < 1) return null;
    const edge = (adj.home.offense - adj.away.offense) * 0.02;
    const p = clamp(0.5 + (h.points_won_pct - a.points_won_pct) / 2 + edge, 0.3, 0.7);
    const g = rallyGame(p, target, cap);
    const n = d.context.bestOf ?? defaultBestOf;
    const sm = setMarkets(setScores(g, n));
    return {
      coverage,
      method: label,
      expected: [
        { label: "Szansa wygrania punktu", home: p, away: 1 - p, fmt: "pct" },
        { label: "Szansa wygrania gema", home: g, away: 1 - g, fmt: "pct" },
        { label: "Szansa wygranej (model)", home: sm.pHome, away: 1 - sm.pHome, fmt: "pct" },
      ],
      price: sm.price,
    };
  };
}

// ─────────────────────────────── Hockey ────────────────────────────────
function hockey(d: EventDossier, adj: Adjust): ModelOutput | null {
  const inp = inputs(d, ["xgf60", "xga60", "gsax60"]);
  const { h, a } = inp;
  if (inp.coverage < 1) return null;
  const est = xgEstimated(d);
  const coverage = est ? ESTIMATED_COVERAGE : inp.coverage;
  const avg = d.context.leagueAvg ?? 3.0;
  const hfa = d.context.neutralVenue ? 1 : 1.05;
  // Goalie quality: goals saved above expected per 60 subtracted from the shooter's λ.
  const lh = clamp(((h.xgf60 / avg) * (a.xga60 / avg) * avg * hfa - a.gsax60 * 0.85) * adj.home.offense * adj.away.leak, 0.5, 7);
  const la = clamp(((a.xgf60 / avg) * (h.xga60 / avg) * avg / hfa - h.gsax60 * 0.85) * adj.away.offense * adj.home.leak, 0.5, 7);
  const m = scoreMatrix(lh, la, 12, 0);
  const joint = (p: (x: number, y: number) => boolean) => sumMatrix(m, p);
  const pH = joint((x, y) => x > y);
  const pD = joint((x, y) => x === y);
  const pA = 1 - pH - pD;
  const lines = discreteLines(joint);
  return {
    coverage,
    method: est
      ? "Poisson na xG szacowanym ze strzałów na bramkę i GSAx bramkarzy (czas regulaminowy)"
      : "Poisson na xGF/60 i xGA/60 z korektą GSAx bramkarzy (czas regulaminowy)",
    expected: [
      { label: "Oczekiwane gole (60 min)", home: lh, away: la, fmt: "dec2" },
      { label: "Wygrana w 60 min (model)", home: pH, away: pA, fmt: "pct" },
    ],
    price: (market, selection, line) => threeWay(pH, pD, pA, market, selection) ?? lines(market, selection, line),
  };
}

// ─────────────────────────────── Handball / Rugby (normal margin) ──────
function normalMargin(
  offKey: string,
  defKey: string,
  hcaPts: number,
  sdMargin: number,
  sdTotal: number,
  fallbackAvg: number,
  method: string,
) {
  return (d: EventDossier, adj: Adjust): ModelOutput | null => {
    const { h, a, coverage } = inputs(d, [offKey, defKey]);
    if (coverage < 1) return null;
    const avg = d.context.leagueAvg ?? fallbackAvg;
    const hca = d.context.neutralVenue ? 0 : hcaPts;
    const ph = ((h[offKey] / avg) * (a[defKey] / avg) * avg) * adj.home.offense * adj.away.leak + hca / 2;
    const pa = ((a[offKey] / avg) * (h[defKey] / avg) * avg) * adj.away.offense * adj.home.leak - hca / 2;
    const mu = ph - pa;
    const pDraw = normCdf(0.5, mu, sdMargin) - normCdf(-0.5, mu, sdMargin);
    const pH = 1 - normCdf(0.5, mu, sdMargin);
    const pA = normCdf(-0.5, mu, sdMargin);
    return {
      coverage,
      method,
      expected: [
        { label: "Oczekiwany wynik", home: ph, away: pa, fmt: "dec1" },
        { label: "Szansa wygranej (model)", home: pH, away: pA, fmt: "pct" },
      ],
      price(market, selection, line) {
        const tw = threeWay(pH, pDraw, pA, market, selection);
        if (tw) return tw;
        if (market === "handicap" && line != null) {
          const m = selection === "home" ? mu : -mu;
          return { win: 1 - normCdf(-line, m, sdMargin), push: 0 };
        }
        if (market === "total" && line != null) {
          const over = 1 - normCdf(line, ph + pa, sdTotal);
          return selection === "over" ? { win: over, push: 0 } : { win: 1 - over, push: 0 };
        }
        return null;
      },
    };
  };
}

// ─────────────────────────────── Baseball ──────────────────────────────
function baseball(d: EventDossier, adj: Adjust): ModelOutput | null {
  const { h, a, coverage } = inputs(d, ["runs_for", "runs_against", "sp_fip"]);
  if (coverage < 1) return null;
  const avg = d.context.leagueAvg ?? 4.4;
  const lgFip = 4.15;
  const hfa = d.context.neutralVenue ? 1 : 1.03;
  const lh = clamp((h.runs_for / avg) * (a.runs_against / avg) * avg * Math.pow(a.sp_fip / lgFip, 0.55) * hfa * adj.home.offense * adj.away.leak, 1, 10);
  const la = clamp((a.runs_for / avg) * (h.runs_against / avg) * avg * Math.pow(h.sp_fip / lgFip, 0.55) / hfa * adj.away.offense * adj.home.leak, 1, 10);
  const m = scoreMatrix(lh, la, 22, 0);
  const joint = (p: (x: number, y: number) => boolean) => sumMatrix(m, p);
  const tie = joint((x, y) => x === y);
  const extra = lh / (lh + la);
  const pH = joint((x, y) => x > y) + tie * extra;
  const lines = discreteLines(joint);
  return {
    coverage,
    method: "Poisson runów z korektą FIP startujących miotaczy; dogrywka proporcjonalnie",
    expected: [
      { label: "Oczekiwane runy", home: lh, away: la, fmt: "dec2" },
      { label: "Szansa wygranej (model)", home: pH, away: 1 - pH, fmt: "pct" },
    ],
    price(market, selection, line) {
      if (market === "match_winner") {
        if (selection === "home") return { win: pH, push: 0 };
        if (selection === "away") return { win: 1 - pH, push: 0 };
        return null;
      }
      return lines(market, selection, line);
    },
  };
}

// ─────────────────────────────── Cricket (Elo) ─────────────────────────
function cricket(d: EventDossier, adj: Adjust): ModelOutput | null {
  const { h, a, coverage } = inputs(d, ["elo"]);
  if (coverage < 1) return null;
  const hfa = d.context.neutralVenue ? 0 : 40;
  const base = 1 / (1 + Math.pow(10, -(h.elo - a.elo + hfa) / 400));
  const pH = sigmoid(logit(base) + Math.log(adj.home.offense / adj.away.offense) * 2);
  return {
    coverage,
    method: "Elo dla formatu rozgrywek z przewagą gospodarza",
    expected: [{ label: "Szansa wygranej (model)", home: pH, away: 1 - pH, fmt: "pct" }],
    price(market, selection) {
      if (market !== "match_winner") return null;
      if (selection === "home") return { win: pH, push: 0 };
      if (selection === "away") return { win: 1 - pH, push: 0 };
      return null;
    },
  };
}

// ─────────────────────── Results-only fallbacks (PARTIAL data) ───────────────────────
// Used when the advanced statistics a discipline's model needs are missing but
// real results are available. Same model families, fed with scoring rates
// (opponent-adjusted, season + recent), never with invented numbers.

function goalsPoisson(avgDefault: number, maxGoals: number, label: string) {
  return (d: EventDossier, adj: Adjust): ModelOutput | null => {
    const { h, a, coverage } = inputs(d, ["goals_for", "goals_against"]);
    if (coverage < 1) return null;
    const avg = d.context.leagueAvg ?? avgDefault;
    const hfa = d.context.neutralVenue ? 1 : 1.08;
    const lh = clamp(((h.goals_for / avg) * (a.goals_against / avg) * avg * hfa) * adj.home.offense * adj.away.leak, 0.15, maxGoals);
    const la = clamp(((a.goals_for / avg) * (h.goals_against / avg) * avg / hfa) * adj.away.offense * adj.home.leak, 0.15, maxGoals);
    const m = scoreMatrix(lh, la, maxGoals + 4, d.sport === "football" ? -0.06 : 0);
    const joint = (p: (x: number, y: number) => boolean) => sumMatrix(m, p);
    const pH = joint((x, y) => x > y);
    const pD = joint((x, y) => x === y);
    const pA = 1 - pH - pD;
    const lines = discreteLines(joint);
    return {
      coverage: RESULTS_COVERAGE,
      tier: "results",
      method: label,
      expected: [
        { label: "Oczekiwane gole (z wyników)", home: lh, away: la, fmt: "dec2" },
        { label: "Szansa wygranej (model)", home: pH, away: pA, fmt: "pct" },
      ],
      price(market, selection, line) {
        if (market === "btts" && d.sport === "football") {
          const yes = joint((x, y) => x > 0 && y > 0);
          return selection === "yes" ? { win: yes, push: 0 } : { win: 1 - yes, push: 0 };
        }
        return threeWay(pH, pD, pA, market, selection) ?? lines(market, selection, line);
      },
    };
  };
}

function pointsMargin(d: EventDossier, adj: Adjust): ModelOutput | null {
  const { h, a, coverage } = inputs(d, ["points_for", "points_against"]);
  if (coverage < 1) return null;
  const avg = d.context.leagueAvg ?? (h.points_for + a.points_for + h.points_against + a.points_against) / 4;
  const hca = d.context.neutralVenue ? 0 : 2.6;
  const ph = (h.points_for / avg) * (a.points_against / avg) * avg * adj.home.offense * adj.away.leak + hca / 2;
  const pa = (a.points_for / avg) * (h.points_against / avg) * avg * adj.away.offense * adj.home.leak - hca / 2;
  const mu = ph - pa;
  const sdMargin = 12.2;
  const pHome = 1 - normCdf(0, mu, sdMargin);
  return {
    coverage: RESULTS_COVERAGE,
    tier: "results",
    method: "Rozkład normalny marginesu z punktów zdobytych/straconych (bez ORtg/DRtg i tempa)",
    expected: [
      { label: "Oczekiwane punkty (z wyników)", home: ph, away: pa, fmt: "dec1" },
      { label: "Szansa wygranej (model)", home: pHome, away: 1 - pHome, fmt: "pct" },
    ],
    price(market, selection, line) {
      if (market === "match_winner") {
        if (selection === "home") return { win: pHome, push: 0 };
        if (selection === "away") return { win: 1 - pHome, push: 0 };
        return null;
      }
      if (market === "handicap" && line != null) {
        const m = selection === "home" ? mu : -mu;
        return { win: 1 - normCdf(-line, m, sdMargin), push: 0 };
      }
      if (market === "total" && line != null) {
        const over = 1 - normCdf(line, ph + pa, 17.5);
        return selection === "over" ? { win: over, push: 0 } : { win: 1 - over, push: 0 };
      }
      return null;
    },
  };
}

function runsOnly(d: EventDossier, adj: Adjust): ModelOutput | null {
  const { h, a, coverage } = inputs(d, ["runs_for", "runs_against"]);
  if (coverage < 1) return null;
  const avg = d.context.leagueAvg ?? 4.4;
  const hfa = d.context.neutralVenue ? 1 : 1.03;
  const lh = clamp((h.runs_for / avg) * (a.runs_against / avg) * avg * hfa * adj.home.offense * adj.away.leak, 1, 10);
  const la = clamp((a.runs_for / avg) * (h.runs_against / avg) * avg / hfa * adj.away.offense * adj.home.leak, 1, 10);
  const m = scoreMatrix(lh, la, 22, 0);
  const joint = (p: (x: number, y: number) => boolean) => sumMatrix(m, p);
  const tie = joint((x, y) => x === y);
  const pH = joint((x, y) => x > y) + tie * (lh / (lh + la));
  const lines = discreteLines(joint);
  return {
    coverage: RESULTS_COVERAGE,
    tier: "results",
    method: "Poisson runów z wyników (bez danych startujących miotaczy)",
    expected: [
      { label: "Oczekiwane runy (z wyników)", home: lh, away: la, fmt: "dec2" },
      { label: "Szansa wygranej (model)", home: pH, away: 1 - pH, fmt: "pct" },
    ],
    price(market, selection, line) {
      if (market === "match_winner") {
        if (selection === "home") return { win: pH, push: 0 };
        if (selection === "away") return { win: 1 - pH, push: 0 };
        return null;
      }
      return lines(market, selection, line);
    },
  };
}

/** Set sports: opponent-adjusted share of sets won → per-set probability (log5) → best-of-n. */
function setsShare(defaultBestOf: 3 | 5 | 7, label: string) {
  return (d: EventDossier, adj: Adjust): ModelOutput | null => {
    const { h, a, coverage } = inputs(d, ["sets_won_pct"]);
    if (coverage < 1) return null;
    const x = clamp(h.sets_won_pct, 0.05, 0.95);
    const y = clamp(a.sets_won_pct, 0.05, 0.95);
    const edge = (adj.home.offense - adj.away.offense) * 0.03;
    const s = clamp((x * (1 - y)) / (x * (1 - y) + y * (1 - x)) + edge, 0.08, 0.92);
    const n = d.context.bestOf ?? defaultBestOf;
    const sm = setMarkets(setScores(s, n));
    return {
      coverage: RESULTS_COVERAGE,
      tier: "results",
      method: label,
      expected: [
        { label: "Wygrane sety % (z wyników)", home: h.sets_won_pct, away: a.sets_won_pct, fmt: "pct" },
        { label: "Szansa wygrania seta", home: s, away: 1 - s, fmt: "pct" },
        { label: "Szansa wygranej (model)", home: sm.pHome, away: 1 - sm.pHome, fmt: "pct" },
      ],
      price: (market, selection, line) => (d.sport === "tennis" && market === "total" ? null : sm.price(market, selection, line)),
    };
  };
}

type Model = (d: EventDossier, adj: Adjust) => ModelOutput | null;
const full = (m: Model): Model => (d, adj) => {
  const out = m(d, adj);
  return out ? { ...out, tier: out.tier ?? "full" } : null;
};
const firstOf = (...ms: Model[]): Model => (d, adj) => {
  for (const m of ms) {
    const out = m(d, adj);
    if (out) return out;
  }
  return null;
};

const MODELS: Record<Sport, Model> = {
  football: firstOf(full(football), goalsPoisson(1.35, 6, "Poisson (Dixon–Coles) na golach zdobytych/straconych — brak xG dla tej ligi")),
  basketball: firstOf(full(basketball), pointsMargin),
  tennis: firstOf(full(tennis), setsShare(3, "Udział wygranych setów (log5) → best of n — brak statystyk serwisu/returnu")),
  volleyball: firstOf(full(volleyball), setsShare(5, "Udział wygranych setów (log5) → best of 5 — brak statystyk punktowych")),
  hockey: firstOf(full(hockey), goalsPoisson(3.0, 8, "Poisson na golach z wyników (z dogrywkami) — brak xGF/xGA i GSAx")),
  handball: full(normalMargin("goals_for", "goals_against", 2.2, 5.4, 7.5, 28, "Rozkład normalny różnicy bramek z ratingów ataku/obrony")),
  rugby: full(normalMargin("points_for", "points_against", 3.5, 13.5, 15, 24, "Rozkład normalny różnicy punktów z ratingów ataku/obrony")),
  baseball: firstOf(full(baseball), runsOnly),
  cricket: full(cricket),
  table_tennis: firstOf(full(racket(11, undefined, 5, "Model wymian → gem do 11 → best of 5")), setsShare(5, "Udział wygranych gemów (log5) → best of 5 — brak statystyk punktowych")),
  badminton: firstOf(full(racket(21, 30, 3, "Model wymian → gem do 21 (max 30) → best of 3")), setsShare(3, "Udział wygranych gemów (log5) → best of 3 — brak statystyk punktowych")),
};

export function runModel(d: EventDossier, adj: Adjust = NEUTRAL): ModelOutput | null {
  return MODELS[d.sport](d, adj);
}
