import { describe, expect, it } from "vitest";
import { breakdown, calibration, couponReturn, cumulative, effectiveOdds, sampleVerdict, summarize, wilson, type CouponOutcome, type PickOutcome } from "@/lib/performance";

let nextId = 1;
const c = (slateDate: string, status: CouponOutcome["status"], legs: Array<[number, PickOutcome["result"]]>): CouponOutcome => ({
  id: nextId++,
  slateDate,
  status,
  legs: legs.map(([price, result]) => ({ price, result })),
});

describe("returns and tax", () => {
  it("void legs count as 1.00", () => {
    expect(effectiveOdds([{ price: 1.25, result: "WIN" }, { price: 1.3, result: "VOID" }])).toBeCloseTo(1.25, 6);
  });

  it("Polish 12% stake tax reduces the stake that works, not the payout", () => {
    const won = c("2026-12-01", "WIN", [[1.25, "WIN"], [1.25, "WIN"], [1.25, "WIN"], [1.25, "WIN"], [1.25, "WIN"]]);
    expect(couponReturn(won, 1, false)).toBeCloseTo(3.0518, 3);
    expect(couponReturn(won, 1, true)).toBeCloseTo(0.88 * 3.0518, 3);
    expect(couponReturn(c("2026-12-01", "LOSS", [[1.25, "LOSS"]]), 1, true)).toBe(0);
  });
});

describe("summary", () => {
  const coupons = [
    c("2026-12-01", "WIN", [[1.25, "WIN"], [1.25, "WIN"], [1.25, "WIN"], [1.25, "WIN"], [1.25, "WIN"]]),
    c("2026-12-02", "LOSS", [[1.25, "WIN"], [1.25, "LOSS"]]),
    c("2026-12-02", "LOSS", [[1.25, "LOSS"]]),
    c("2026-12-03", "PENDING", [[1.25, "PENDING"]]),
  ];
  const s = summarize(coupons, { stake: 1, bankroll: 100, tax: false });

  it("counts, profit, ROI vs yield", () => {
    expect(s.settled).toBe(3);
    expect(s.won).toBe(1);
    expect(s.pending).toBe(1);
    expect(s.staked).toBe(3);
    expect(s.profit).toBeCloseTo(3.0518 - 3, 3);
    expect(s.yield).toBeCloseTo(s.profit / 3, 6);
    expect(s.roi).toBeCloseTo(s.profit / 100, 6);
    expect(s.longestLosing).toBe(2);
  });

  it("cumulative series ends at total profit", () => {
    const series = cumulative(coupons, { stake: 1, tax: false });
    expect(series.at(-1)!.profit).toBeCloseTo(s.profit, 2);
  });
});

describe("calibration and samples", () => {
  const picks: PickOutcome[] = Array.from({ length: 200 }, (_, i) => ({
    sport: i % 2 ? ("football" as const) : ("tennis" as const),
    market: "match_winner" as const,
    bookmaker: "sts" as const,
    price: 1.25,
    blendedProb: 0.8,
    result: i % 5 === 0 ? ("LOSS" as const) : ("WIN" as const),
  }));

  it("a perfectly calibrated sample sits on the diagonal", () => {
    const cal = calibration(picks);
    const bin = cal.bins.find((b) => b.n > 0)!;
    expect(bin.observed).toBeCloseTo(0.8, 6);
    expect(cal.brier).toBeCloseTo(0.16, 6);
  });

  it("breakdowns partition the picks", () => {
    const by = breakdown(picks, "sport", false);
    expect(by.reduce((a, b) => a + b.n, 0)).toBe(200);
  });

  it("small samples are flagged and Wilson intervals are wide", () => {
    expect(sampleVerdict(12, 60).level).toBe("insufficient");
    const ci = wilson(8, 10)!;
    expect(ci.hi - ci.lo).toBeGreaterThan(0.3);
  });
});
