/**
 * Numerical primitives for the statistical layer. Pure functions, no I/O —
 * everything here is unit-tested in math.test.ts.
 */

export const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

export function logit(p: number) {
  const q = clamp(p, 1e-6, 1 - 1e-6);
  return Math.log(q / (1 - q));
}

export function sigmoid(x: number) {
  return 1 / (1 + Math.exp(-x));
}

/** Standard normal CDF (Abramowitz–Stegun 7.1.26, |err| < 1.5e-7). */
export function normCdf(x: number, mean = 0, sd = 1) {
  const z = (x - mean) / (sd * Math.SQRT2);
  const t = 1 / (1 + 0.3275911 * Math.abs(z));
  const y =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t *
      Math.exp(-z * z);
  return 0.5 * (1 + (z >= 0 ? y : -y));
}

export function poissonPmf(k: number, lambda: number) {
  if (lambda <= 0) return k === 0 ? 1 : 0;
  let logP = -lambda + k * Math.log(lambda);
  for (let i = 2; i <= k; i++) logP -= Math.log(i);
  return Math.exp(logP);
}

/**
 * Joint score distribution for two Poisson scorers with the Dixon–Coles
 * low-score correction (rho < 0 inflates 0-0 and 1-1, deflates 1-0/0-1).
 */
export function scoreMatrix(lambdaHome: number, lambdaAway: number, maxGoals = 10, rho = 0): number[][] {
  const m: number[][] = [];
  let total = 0;
  for (let h = 0; h <= maxGoals; h++) {
    m[h] = [];
    for (let a = 0; a <= maxGoals; a++) {
      let p = poissonPmf(h, lambdaHome) * poissonPmf(a, lambdaAway);
      if (rho !== 0) {
        if (h === 0 && a === 0) p *= 1 - lambdaHome * lambdaAway * rho;
        else if (h === 0 && a === 1) p *= 1 + lambdaHome * rho;
        else if (h === 1 && a === 0) p *= 1 + lambdaAway * rho;
        else if (h === 1 && a === 1) p *= 1 - rho;
      }
      m[h][a] = Math.max(0, p);
      total += m[h][a];
    }
  }
  for (const row of m) for (let a = 0; a < row.length; a++) row[a] /= total;
  return m;
}

export function sumMatrix(m: number[][], pred: (h: number, a: number) => boolean) {
  let s = 0;
  for (let h = 0; h < m.length; h++) for (let a = 0; a < m[h].length; a++) if (pred(h, a)) s += m[h][a];
  return s;
}

/**
 * Removes the bookmaker margin from a complete market using the power method
 * (find k so that Σ (1/o_i)^k = 1). Unlike proportional scaling it corrects
 * the favourite–longshot bias, which matters at short prices like 1.20–1.30.
 */
export function devigPower(prices: number[]): number[] {
  const implied = prices.map((o) => 1 / o);
  const overround = implied.reduce((a, b) => a + b, 0);
  if (overround <= 1) return implied.map((p) => p / overround);
  let lo = 1;
  let hi = 5;
  for (let i = 0; i < 60; i++) {
    const k = (lo + hi) / 2;
    const s = implied.reduce((a, p) => a + Math.pow(p, k), 0);
    if (s > 1) lo = k;
    else hi = k;
  }
  const k = (lo + hi) / 2;
  return implied.map((p) => Math.pow(p, k));
}

export function overround(prices: number[]) {
  return prices.reduce((a, o) => a + 1 / o, 0) - 1;
}

/** Probability that a player with point-win prob p holds a standard tennis game. */
export function tennisHold(p: number) {
  const q = 1 - p;
  const deuce = (p * p) / (1 - 2 * p * q);
  return p ** 4 * (1 + 4 * q + 10 * q * q) + 20 * p ** 3 * q ** 3 * deuce;
}

/** Tiebreak (first to 7, win by 2) — A serves first; serve alternates every 2 points after the first. */
export function tiebreakWin(pa: number, pb: number) {
  const memo = new Map<string, number>();
  const f = (a: number, b: number): number => {
    if (a >= 7 && a - b >= 2) return 1;
    if (b >= 7 && b - a >= 2) return 0;
    if (a >= 6 && b >= 6 && a === b) {
      // from 6-6 onward: two-point cycles, one serve each
      const win2 = pa * (1 - pb);
      const lose2 = (1 - pa) * pb;
      return win2 / (win2 + lose2);
    }
    const key = `${a}-${b}`;
    const hit = memo.get(key);
    if (hit !== undefined) return hit;
    const n = a + b;
    const aServes = n === 0 || Math.floor((n - 1) / 2) % 2 === 1;
    const p = aServes ? pa : 1 - pb;
    const r = p * f(a + 1, b) + (1 - p) * f(a, b + 1);
    memo.set(key, r);
    return r;
  };
  return f(0, 0);
}

/** Set win probability for A given point-win probs on own serve (pa) and B's serve (pb). */
export function tennisSet(pa: number, pb: number) {
  const ha = tennisHold(pa);
  const hb = tennisHold(pb);
  const tb = tiebreakWin(pa, pb);
  const memo = new Map<string, number>();
  const f = (a: number, b: number): number => {
    if (a === 6 && b <= 4) return 1;
    if (b === 6 && a <= 4) return 0;
    if (a === 7) return 1;
    if (b === 7) return 0;
    if (a === 6 && b === 6) return tb;
    const key = `${a}-${b}`;
    const hit = memo.get(key);
    if (hit !== undefined) return hit;
    const aServes = (a + b) % 2 === 0;
    const p = aServes ? ha : 1 - hb;
    const r = p * f(a + 1, b) + (1 - p) * f(a, b + 1);
    memo.set(key, r);
    return r;
  };
  return f(0, 0);
}

/** Best-of-N match from independent set probability s. */
export function bestOf(s: number, n: 3 | 5 | 7) {
  const need = (n + 1) / 2;
  let p = 0;
  for (let lost = 0; lost < need; lost++) p += comb(need - 1 + lost, lost) * s ** need * (1 - s) ** lost;
  return p;
}

/** Distribution of sets won by the loser etc. Returns P(match finishes in exactly k sets). */
export function bestOfLengths(s: number, n: 3 | 5 | 7) {
  const need = (n + 1) / 2;
  const out: Record<number, number> = {};
  for (let lost = 0; lost < need; lost++) {
    const pa = comb(need - 1 + lost, lost) * s ** need * (1 - s) ** lost;
    const pb = comb(need - 1 + lost, lost) * (1 - s) ** need * s ** lost;
    out[need + lost] = (out[need + lost] ?? 0) + pa + pb;
  }
  return out;
}

export function comb(n: number, k: number) {
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return r;
}

/**
 * Rally-point game to `target`, win by 2 (volleyball 25/15, badminton 21 cap 30,
 * table tennis 11). p = probability A wins any rally.
 */
export function rallyGame(p: number, target: number, cap?: number) {
  const memo = new Map<string, number>();
  const f = (a: number, b: number): number => {
    if (cap && a === cap) return 1;
    if (cap && b === cap) return 0;
    if (a >= target && a - b >= 2) return 1;
    if (b >= target && b - a >= 2) return 0;
    if (a >= target - 1 && b >= target - 1 && a === b && !cap) {
      return (p * p) / (p * p + (1 - p) * (1 - p));
    }
    const key = `${a}-${b}`;
    const hit = memo.get(key);
    if (hit !== undefined) return hit;
    const r = p * f(a + 1, b) + (1 - p) * f(a, b + 1);
    memo.set(key, r);
    return r;
  };
  return f(0, 0);
}

/** Volleyball best-of-5: four sets to 25, decider to 15. Returns {match, lengths}. */
export function volleyballMatch(p: number) {
  const s = rallyGame(p, 25);
  const s5 = rallyGame(p, 15);
  const memo = new Map<string, number>();
  const win = (a: number, b: number): number => {
    if (a === 3) return 1;
    if (b === 3) return 0;
    const key = `${a}-${b}`;
    const hit = memo.get(key);
    if (hit !== undefined) return hit;
    const ps = a === 2 && b === 2 ? s5 : s;
    const r = ps * win(a + 1, b) + (1 - ps) * win(a, b + 1);
    memo.set(key, r);
    return r;
  };
  const p30 = s ** 3;
  const p03 = (1 - s) ** 3;
  const p31 = 3 * s ** 3 * (1 - s);
  const p13 = 3 * (1 - s) ** 3 * s;
  const reach22 = 6 * s * s * (1 - s) * (1 - s);
  return {
    match: win(0, 0),
    set: s,
    threeSets: p30 + p03,
    fourSets: p31 + p13,
    fiveSets: reach22,
    winAtLeastOneSet: 1 - p03,
    loseAtLeastOneSet: 1 - p30,
  };
}

export function mean(xs: number[]) {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN;
}

export function stdev(xs: number[]) {
  if (xs.length < 2) return NaN;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1));
}

export function weightedMean(xs: number[], ws: number[]) {
  let s = 0;
  let w = 0;
  for (let i = 0; i < xs.length; i++) {
    s += xs[i] * ws[i];
    w += ws[i];
  }
  return w > 0 ? s / w : NaN;
}

/** Deterministic PRNG (mulberry32) for the demo provider and tests. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashString(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function round(x: number, d = 2) {
  const f = 10 ** d;
  return Math.round(x * f) / f;
}
