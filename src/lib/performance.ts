import { BOOKMAKER_LABEL, MARKET_LABEL, PL_STAKE_TAX, SPORT_LABEL, type Bookmaker, type Market, type Result, type Sport } from "./domain";

/**
 * Pure performance maths, shared by the server (queries) and tests.
 * ROI   = profit / bankroll (return on the capital set aside)
 * Yield = profit / turnover (return per unit staked)
 * With the Polish 12% stake tax, a stake S buys a bet of 0.88·S.
 */

export interface CouponOutcome {
  id: number;
  slateDate: string;
  status: Result;
  legs: Array<{ price: number; result: Result }>;
}

export interface PickOutcome {
  sport: Sport;
  market: Market;
  bookmaker: Bookmaker;
  price: number;
  blendedProb: number;
  result: Result;
}

export function effectiveOdds(legs: Array<{ price: number; result: Result }>) {
  return legs.filter((l) => l.result !== "VOID").reduce((a, l) => a * l.price, 1);
}

export function couponReturn(c: CouponOutcome, stake: number, tax: boolean) {
  const net = tax ? 1 - PL_STAKE_TAX : 1;
  if (c.status === "WIN") return stake * net * effectiveOdds(c.legs);
  if (c.status === "VOID") return stake * net; // returned as a 1.00 bet
  return 0;
}

export interface Summary {
  coupons: number;
  settled: number;
  won: number;
  lost: number;
  voided: number;
  pending: number;
  hitRate: number | null;
  avgOdds: number | null;
  staked: number;
  returned: number;
  profit: number;
  roi: number | null;
  yield: number | null;
  maxDrawdown: number;
  longestLosing: number;
}

export function summarize(coupons: CouponOutcome[], o: { stake: number; bankroll: number; tax: boolean }): Summary {
  const settled = coupons.filter((c) => c.status !== "PENDING");
  const won = settled.filter((c) => c.status === "WIN").length;
  const lost = settled.filter((c) => c.status === "LOSS").length;
  const voided = settled.filter((c) => c.status === "VOID").length;
  const staked = settled.length * o.stake;
  const returned = settled.reduce((a, c) => a + couponReturn(c, o.stake, o.tax), 0);
  const profit = returned - staked;
  let peak = 0;
  let run = 0;
  let maxDd = 0;
  let streak = 0;
  let longest = 0;
  for (const c of [...settled].sort((a, b) => a.slateDate.localeCompare(b.slateDate) || a.id - b.id)) {
    run += couponReturn(c, o.stake, o.tax) - o.stake;
    peak = Math.max(peak, run);
    maxDd = Math.max(maxDd, peak - run);
    streak = c.status === "LOSS" ? streak + 1 : 0;
    longest = Math.max(longest, streak);
  }
  return {
    coupons: coupons.length,
    settled: settled.length,
    won,
    lost,
    voided,
    pending: coupons.length - settled.length,
    hitRate: won + lost ? won / (won + lost) : null,
    avgOdds: settled.length ? settled.reduce((a, c) => a + effectiveOdds(c.legs), 0) / settled.length : null,
    staked,
    returned,
    profit,
    roi: settled.length ? profit / o.bankroll : null,
    yield: staked ? profit / staked : null,
    maxDrawdown: maxDd,
    longestLosing: longest,
  };
}

export function cumulative(coupons: CouponOutcome[], o: { stake: number; tax: boolean }) {
  const byDay = new Map<string, number>();
  for (const c of coupons) {
    if (c.status === "PENDING") continue;
    byDay.set(c.slateDate, (byDay.get(c.slateDate) ?? 0) + couponReturn(c, o.stake, o.tax) - o.stake);
  }
  let acc = 0;
  return [...byDay.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, p]) => {
      acc += p;
      return { date, profit: Math.round(acc * 100) / 100, day: Math.round(p * 100) / 100 };
    });
}

export interface Breakdown {
  key: string;
  label: string;
  n: number;
  wins: number;
  losses: number;
  hitRate: number | null;
  avgPrice: number;
  expected: number;
  /** Flat 1-unit singles P/L — isolates leg quality from coupon variance. */
  singlesYield: number | null;
}

const ODDS_BUCKETS: Array<[number, number, string]> = [
  [0, 1.22, "do 1,21"],
  [1.22, 1.25, "1,22–1,24"],
  [1.25, 1.28, "1,25–1,27"],
  [1.28, 99, "1,28+"],
];

export function breakdown(picks: PickOutcome[], by: "sport" | "market" | "bookmaker" | "odds", tax: boolean): Breakdown[] {
  const keyOf = (p: PickOutcome): [string, string] => {
    if (by === "sport") return [p.sport, SPORT_LABEL[p.sport] ?? p.sport];
    if (by === "market") return [p.market, MARKET_LABEL[p.market] ?? p.market];
    if (by === "bookmaker") return [p.bookmaker, BOOKMAKER_LABEL[p.bookmaker] ?? p.bookmaker];
    const b = ODDS_BUCKETS.find(([lo, hi]) => p.price >= lo && p.price < hi) ?? ODDS_BUCKETS[ODDS_BUCKETS.length - 1];
    return [b[2], b[2]];
  };
  const groups = new Map<string, { label: string; xs: PickOutcome[] }>();
  for (const p of picks) {
    if (p.result === "PENDING") continue;
    const [k, label] = keyOf(p);
    const g = groups.get(k) ?? { label, xs: [] };
    g.xs.push(p);
    groups.set(k, g);
  }
  const net = tax ? 1 - PL_STAKE_TAX : 1;
  const order = by === "odds" ? ODDS_BUCKETS.map((b) => b[2]) : null;
  return [...groups.entries()]
    .map(([key, g]) => {
      const graded = g.xs.filter((p) => p.result !== "VOID");
      const wins = graded.filter((p) => p.result === "WIN").length;
      const pl = g.xs.reduce((a, p) => a + (p.result === "WIN" ? p.price * net - 1 : p.result === "VOID" ? net - 1 : -1), 0);
      return {
        key,
        label: g.label,
        n: g.xs.length,
        wins,
        losses: graded.length - wins,
        hitRate: graded.length ? wins / graded.length : null,
        avgPrice: g.xs.reduce((a, p) => a + p.price, 0) / g.xs.length,
        expected: graded.length ? graded.reduce((a, p) => a + p.blendedProb, 0) / graded.length : 0,
        singlesYield: g.xs.length ? pl / g.xs.length : null,
      };
    })
    .sort((a, b) => (order ? order.indexOf(a.key) - order.indexOf(b.key) : b.n - a.n));
}

export interface CalibrationBin {
  label: string;
  predicted: number;
  observed: number;
  n: number;
}

export function calibration(picks: PickOutcome[]): { bins: CalibrationBin[]; brier: number | null; brierMarket: number | null; n: number } {
  const graded = picks.filter((p) => p.result === "WIN" || p.result === "LOSS");
  const edges = [0.6, 0.7, 0.75, 0.8, 0.85, 0.9, 1.01];
  const bins: CalibrationBin[] = [];
  for (let i = 0; i < edges.length - 1; i++) {
    const xs = graded.filter((p) => p.blendedProb >= edges[i] && p.blendedProb < edges[i + 1]);
    if (!xs.length) continue;
    bins.push({
      label: `${Math.round(edges[i] * 100)}–${Math.min(100, Math.round(edges[i + 1] * 100))}%`,
      predicted: xs.reduce((a, p) => a + p.blendedProb, 0) / xs.length,
      observed: xs.filter((p) => p.result === "WIN").length / xs.length,
      n: xs.length,
    });
  }
  const y = (p: PickOutcome) => (p.result === "WIN" ? 1 : 0);
  const brier = graded.length ? graded.reduce((a, p) => a + (p.blendedProb - y(p)) ** 2, 0) / graded.length : null;
  // Market baseline: implied probability with a typical 5% margin removed.
  const brierMarket = graded.length ? graded.reduce((a, p) => a + (Math.min(0.99, 1 / p.price / 1.05) - y(p)) ** 2, 0) / graded.length : null;
  return { bins, brier, brierMarket, n: graded.length };
}

/** Plain-language sample-size guard: no conclusions from a short streak. */
export function sampleVerdict(settledCoupons: number, gradedPicks: number) {
  if (settledCoupons < 30) return { level: "insufficient" as const, text: `Tylko ${settledCoupons} rozliczonych kuponów. To za mało, by oceniać skuteczność — wynik jest zdominowany przez wariancję.` };
  if (settledCoupons < 150 || gradedPicks < 400) return { level: "early" as const, text: `${settledCoupons} kuponów i ${gradedPicks} typów to wczesna próba. Traktuj trendy ostrożnie; przedział niepewności trafności jest wciąż szeroki.` };
  return { level: "ok" as const, text: `${settledCoupons} kuponów i ${gradedPicks} typów — próba pozwala na wstępne wnioski.` };
}

/** 95% Wilson interval for a hit rate. */
export function wilson(wins: number, n: number) {
  if (!n) return null;
  const z = 1.96;
  const p = wins / n;
  const d = 1 + (z * z) / n;
  const c = p + (z * z) / (2 * n);
  const m = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return { lo: (c - m) / d, hi: (c + m) / d };
}
