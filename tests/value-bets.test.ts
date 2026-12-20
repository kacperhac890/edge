import { describe, expect, it } from "vitest";
import { findValueBet, TRIAL_TARGET, valueTrial, type TrialBet } from "@/server/engine/value-bets";
import type { Quote } from "@/server/engine/selection";
import { consensusKey, parseMarketOdds, type MarketConsensus } from "@/server/providers/flashscore-odds";

const asOf = new Date("2026-12-20T12:00:00Z");
const o = { asOf, maxAgeMinutes: 30, bookmakers: ["betclic"] as const };
const q = (selection: Quote["selection"], price: number, x: Partial<Quote> = {}): Quote => ({ bookmaker: "betclic", market: "match_winner", selection, line: null, price, available: true, lastUpdate: asOf.toISOString(), ...x });
const market = (home: number, books = 4): MarketConsensus =>
  new Map([
    [consensusKey("match_winner", "home", null), { prob: home, books }],
    [consensusKey("match_winner", "away", null), { prob: 0.25, books }],
  ]);

describe("findValueBet", () => {
  it("takes the best price above the fair one and nothing below it", () => {
    expect(findValueBet([q("home", 2.06), q("away", 4.2)], market(0.5), o)).toMatchObject({ selection: "away", price: 4.2 });
    expect(findValueBet([q("home", 1.99), q("away", 3.9)], market(0.5), o)).toBeNull();
  });

  it("refuses prices too good to be true, stale, withdrawn or checked by too few books", () => {
    expect(findValueBet([q("home", 2.4)], market(0.5), o)).toBeNull();
    expect(findValueBet([q("home", 2.06, { lastUpdate: "2026-12-20T11:00:00Z" })], market(0.5), o)).toBeNull();
    expect(findValueBet([q("home", 2.06, { available: false })], market(0.5), o)).toBeNull();
    expect(findValueBet([q("home", 2.06)], market(0.5, 2), o)).toBeNull();
    expect(findValueBet([q("home", 2.06)], null, o)).toBeNull();
  });
});

describe("valueTrial", () => {
  const bets = (n: number, closing: (i: number) => number | null): TrialBet[] => Array.from({ length: n }, (_, i) => ({ price: 2, result: i % 2 ? "WIN" : "LOSS", closingProb: closing(i) }));

  it("gives no verdict before the fixed number of bets, however good they look", () => {
    expect(valueTrial(bets(TRIAL_TARGET - 1, () => 0.55)).verdict).toBe("collecting");
    expect(valueTrial([])).toMatchObject({ found: 0, roi: null, closing: null, verdict: "collecting" });
  });

  it("passes only when the whole interval is above zero", () => {
    expect(valueTrial(bets(TRIAL_TARGET, (i) => (i % 2 ? 0.53 : 0.51))).verdict).toBe("passed");
    expect(valueTrial(bets(TRIAL_TARGET, (i) => (i % 2 ? 0.6 : 0.4))).verdict).toBe("failed");
  });

  it("counts a refund as zero profit and skips bets without a closing price", () => {
    const t = valueTrial([{ price: 3, result: "WIN", closingProb: null }, { price: 3, result: "VOID", closingProb: 0.3 }, { price: 3, result: "LOSS", closingProb: 0.4 }, { price: 3, result: "PENDING", closingProb: null }]);
    expect(t).toMatchObject({ found: 4, settled: 3, won: 1, closed: 2 });
    expect(t.roi).toBeCloseTo(1 / 3, 10);
  });
});

describe("closing odds", () => {
  it("reads prices marked inactive only for a finished match", () => {
    const odds = [["H", "1.8"], ["A", "4.5"], [null, "3.6"]].map(([eventParticipantId, value]) => ({ eventParticipantId, value, active: false }));
    const body = { data: { findOddsByEventId: { settings: { bookmakers: [] }, odds: [{ bookmakerId: 1, bettingType: "HOME_DRAW_AWAY", bettingScope: "FULL_TIME", odds }] } } };
    expect(parseMarketOdds(body, "football", false).size).toBe(0);
    expect(parseMarketOdds(body, "football", false, true).get(consensusKey("match_winner", "home", null))!.prob).toBeGreaterThan(0.5);
  });
});
