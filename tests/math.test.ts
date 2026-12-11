import { describe, expect, it } from "vitest";
import { bestOf, devigPower, normCdf, overround, poissonPmf, rallyGame, scoreMatrix, sumMatrix, tennisHold, tennisSet, volleyballMatch } from "@/server/engine/math";

describe("probability primitives", () => {
  it("poisson pmf sums to 1", () => {
    let s = 0;
    for (let k = 0; k < 40; k++) s += poissonPmf(k, 2.7);
    expect(s).toBeCloseTo(1, 8);
  });

  it("score matrix is a distribution and Dixon–Coles keeps it normalised", () => {
    for (const rho of [0, -0.1]) {
      const m = scoreMatrix(1.6, 1.1, 10, rho);
      expect(sumMatrix(m, () => true)).toBeCloseTo(1, 4);
      const home = sumMatrix(m, (h, a) => h > a);
      const away = sumMatrix(m, (h, a) => a > h);
      expect(home).toBeGreaterThan(away);
    }
  });

  it("normal cdf is symmetric", () => {
    expect(normCdf(0)).toBeCloseTo(0.5, 6);
    expect(normCdf(1.96)).toBeCloseTo(0.975, 3);
    expect(normCdf(-1) + normCdf(1)).toBeCloseTo(1, 6);
  });
});

describe("margin removal", () => {
  it("power de-vig returns probabilities that sum to 1", () => {
    const prices = [1.25, 5.2, 11];
    expect(overround(prices)).toBeGreaterThan(0); // the margin, e.g. 0.083 = 8.3%
    const p = devigPower(prices);
    expect(p.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6);
    // favourite-longshot bias: the favourite keeps more than its proportional share
    const prop = prices.map((x) => 1 / x / (1 + overround(prices)));
    expect(p[0]).toBeGreaterThan(prop[0]);
    expect(p[2]).toBeLessThan(prop[2]);
  });

  it("a fair two-way book is left unchanged", () => {
    const p = devigPower([2, 2]);
    expect(p[0]).toBeCloseTo(0.5, 6);
  });
});

describe("tennis and rally sports", () => {
  it("hold probability is monotone and symmetric", () => {
    expect(tennisHold(0.5)).toBeCloseTo(0.5, 6);
    expect(tennisHold(0.65)).toBeGreaterThan(tennisHold(0.6));
    expect(tennisHold(0.62)).toBeGreaterThan(0.75);
  });

  it("equal players have a 50% set — the arguments are each player's serve-point probability", () => {
    expect(tennisSet(0.62, 0.62)).toBeCloseTo(0.5, 4);
    expect(tennisSet(0.66, 0.6)).toBeGreaterThan(0.6);
    expect(tennisSet(0.66, 0.6)).toBeLessThan(0.95);
  });

  it("best-of amplifies an edge", () => {
    expect(bestOf(0.6, 5)).toBeGreaterThan(bestOf(0.6, 3));
    expect(bestOf(0.5, 5)).toBeCloseTo(0.5, 6);
  });

  it("rally-point games", () => {
    expect(rallyGame(0.5, 25)).toBeCloseTo(0.5, 6);
    expect(rallyGame(0.53, 25)).toBeGreaterThan(0.6);
    expect(volleyballMatch(0.5).match).toBeCloseTo(0.5, 5);
    expect(volleyballMatch(0.52).match).toBeGreaterThan(rallyGame(0.52, 25));
  });
});
