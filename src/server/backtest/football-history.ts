import type { Market, Selection } from "@/lib/domain";
import type { Settings } from "@/lib/settings-schema";
import { buildCoupons, type LegCandidate } from "../engine/coupons";
import { devigPower } from "../engine/math";
import { MARKET_VALUE_MAX, MARKET_VALUE_MIN } from "../engine/selection";

/**
 * Historical check of the engine's price rule and coupon builder on
 * football-data.co.uk (results and odds of 22 leagues). Bet365 stands in for
 * the offering bookmaker, the market average for "other bookmakers". It tests
 * prices only: that archive has no injuries, line-ups or other sports.
 */

export interface HistoricPick {
  matchId: string;
  day: string;
  league: string;
  home: string;
  away: string;
  market: Market;
  selection: Selection;
  line: number | null;
  price: number;
  /** Margin-free probability of the market average at the time of the price. */
  prob: number;
  /** The same just before kick-off; null when not recorded. */
  closingProb: number | null;
  won: boolean;
}

/** football-data.co.uk files never quote fields; a trailing run of empty columns is normal. */
export function parseCsv(text: string): Array<Record<string, string>> {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.replace(/,/g, "").trim());
  const head = (lines.shift() ?? "").split(",");
  return lines.map((l) => {
    const cells = l.split(",");
    return Object.fromEntries(head.map((h, i) => [h.trim(), (cells[i] ?? "").trim()]).filter(([h]) => h));
  });
}

const isoDay = (d: string) => {
  const m = /^(\d{2})\/(\d{2})\/(\d{2}|\d{4})$/.exec(d);
  return m ? `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${m[2]}-${m[1]}` : null;
};
const prices = (r: Record<string, string>, cols: string[]) => {
  const v = cols.map((c) => (r[c] ? Number(r[c]) : NaN));
  return v.every((x) => Number.isFinite(x) && x > 1) ? v : null;
};

const MARKETS = [
  { market: "match_winner", line: null, cols: ["H", "D", "A"], selections: ["home", "draw", "away"], winner: (h: number, a: number) => (h > a ? 0 : h === a ? 1 : 2) },
  { market: "total", line: 2.5, cols: [">2.5", "<2.5"], selections: ["over", "under"], winner: (h: number, a: number) => (h + a > 2.5 ? 0 : 1) },
] as const;

/** Every priced selection of one league file. Rows without a result or complete odds are skipped, never filled in. */
export function picksFromRows(rows: Array<Record<string, string>>): HistoricPick[] {
  const out: HistoricPick[] = [];
  for (const r of rows) {
    const day = isoDay(r.Date ?? "");
    if (!day || !r.FTHG || !r.FTAG) continue;
    const [h, a] = [Number(r.FTHG), Number(r.FTAG)];
    if (!Number.isInteger(h) || !Number.isInteger(a)) continue;
    for (const m of MARKETS) {
      const own = prices(r, m.cols.map((c) => `B365${c}`));
      const avg = prices(r, m.cols.map((c) => `Avg${c}`));
      if (!own || !avg) continue;
      const fair = devigPower(avg);
      const close = prices(r, m.cols.map((c) => `AvgC${c}`));
      const closing = close ? devigPower(close) : null;
      m.selections.forEach((selection, i) =>
        out.push({
          matchId: `${day}|${r.Div}|${r.HomeTeam}|${r.AwayTeam}`,
          day,
          league: r.Div,
          home: `${r.Div.replace(/\d|C$/g, "")}:${r.HomeTeam}`,
          away: `${r.Div.replace(/\d|C$/g, "")}:${r.AwayTeam}`,
          market: m.market,
          selection,
          line: m.line,
          price: own[i],
          prob: fair[i],
          closingProb: closing ? closing[i] : null,
          won: m.winner(h, a) === i,
        }),
      );
    }
  }
  return out;
}

export const priceConfirmed = (p: HistoricPick) => {
  const v = p.price * p.prob - 1;
  return v >= MARKET_VALUE_MIN - 1e-9 && v <= MARKET_VALUE_MAX + 1e-9;
};

export interface Summary {
  n: number;
  hitRate: number;
  expected: number;
  avgOdds: number;
  /** Profit per unit staked. */
  roi: number;
  /** Standard error of `roi`. */
  se: number;
  longestLosingRun: number;
}

export function summarise(bets: Array<{ odds: number; prob: number; won: boolean }>): Summary {
  const n = bets.length;
  const mean = (f: (b: (typeof bets)[number]) => number) => (n ? bets.reduce((a, b) => a + f(b), 0) / n : 0);
  const roi = mean((b) => (b.won ? b.odds : 0) - 1);
  let run = 0;
  let longest = 0;
  for (const b of bets) {
    run = b.won ? 0 : run + 1;
    longest = Math.max(longest, run);
  }
  return {
    n,
    hitRate: mean((b) => (b.won ? 1 : 0)),
    expected: mean((b) => b.prob),
    avgOdds: mean((b) => b.odds),
    roi,
    se: n ? Math.sqrt(mean((b) => ((b.won ? b.odds : 0) - 1 - roi) ** 2) / n) : 0,
    longestLosingRun: longest,
  };
}

/**
 * Coupons the real builder would have made, day by day. The per-sport cap is
 * lifted to the leg count: the archive holds football only.
 */
export function replayCoupons(picks: HistoricPick[], profile: Settings): Array<{ day: string; odds: number; prob: number; won: boolean; legs: number }> {
  const s: Settings = { ...profile, maxPerSport: profile.maxLegs, enabledBookmakers: ["betclic"] };
  const byDay = new Map<string, HistoricPick[]>();
  for (const p of picks) {
    if (!priceConfirmed(p) || p.price < s.legOddsMin - 1e-9 || p.price > s.legOddsMax + 1e-9) continue;
    const l = byDay.get(p.day);
    if (l) l.push(p);
    else byDay.set(p.day, [p]);
  }
  const out: Array<{ day: string; odds: number; prob: number; won: boolean; legs: number }> = [];
  for (const [day, all] of [...byDay].sort(([a], [b]) => a.localeCompare(b))) {
    // One pick per match, the best-priced one, as in the analysis.
    const best = new Map<string, HistoricPick>();
    for (const p of all) {
      const cur = best.get(p.matchId);
      if (!cur || p.price * p.prob > cur.price * cur.prob) best.set(p.matchId, p);
    }
    const pool = [...best.values()].map(
      (p): LegCandidate => ({
        analysisId: 0,
        eventId: p.matchId,
        sport: "football",
        competitionId: p.league,
        homeId: p.home,
        awayId: p.away,
        label: `${p.home} – ${p.away}`,
        startTime: `${day}T18:00:00.000Z`,
        market: p.market,
        selection: p.selection,
        line: p.line,
        blendedProb: p.prob,
        modelProb: p.prob,
        ev: p.price * p.prob - 1,
        confidence: "HIGH",
        offers: [{ bookmaker: "betclic", price: p.price, ageMin: 0 } as LegCandidate["offers"][number]],
      }),
    );
    for (const c of buildCoupons(pool, new Set(), s, s.maxCoupons, new Date(`${day}T08:00:00.000Z`)).coupons)
      out.push({ day, odds: c.totalOdds, prob: c.combinedProb, won: c.legs.every((l) => best.get(l.eventId)!.won), legs: c.legs.length });
  }
  return out;
}
