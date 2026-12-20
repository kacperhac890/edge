import { describe, expect, it } from "vitest";
import { consensusKey, parseMarketOdds } from "@/server/providers/flashscore-odds";

const price = (value: number, o: object = {}) => ({ eventParticipantId: null, value: String(value), active: true, handicap: null, selection: null, bothTeamsToScore: null, ...o });
const row = (bookmakerId: number, bettingType: string, odds: object[], bettingScope = "FULL_TIME") => ({ bookmakerId, bettingType, bettingScope, odds });
const body = (odds: object[]) => ({
  data: { findOddsByEventId: { settings: { bookmakers: [[1, "STS.pl"], [2, "eFortuna.pl"], [3, "Superbet.pl"], [9, "Betclic.pl"]].map(([id, name]) => ({ bookmaker: { id, name } })) }, odds } },
});
const winner = (b: number, h: number, a: number, d: number) => row(b, "HOME_DRAW_AWAY", [price(h, { eventParticipantId: "H" }), price(a, { eventParticipantId: "A" }), price(d)]);

describe("parseMarketOdds", () => {
  const three = body([winner(1, 2, 4, 3.5), winner(2, 2.05, 3.9, 3.4), winner(3, 1.95, 4.1, 3.6), winner(9, 1.2, 15, 8)]);

  it("takes the median of the other books and ignores Betclic's own row", () => {
    const m = parseMarketOdds(three, "football", false);
    const h = m.get(consensusKey("match_winner", "home", null))!;
    expect(h.books).toBe(3);
    expect(h.prob).toBeGreaterThan(0.45);
    expect(h.prob).toBeLessThan(0.5);
    expect(m.get(consensusKey("double_chance", "home_draw", null))!.prob + m.get(consensusKey("match_winner", "away", null))!.prob).toBeCloseTo(1, 1);
  });

  it("turns the sides around for a reversed fixture", () => {
    const a = parseMarketOdds(three, "football", false);
    const b = parseMarketOdds(three, "football", true);
    expect(b.get(consensusKey("match_winner", "away", null))!.prob).toBeCloseTo(a.get(consensusKey("match_winner", "home", null))!.prob, 10);
    expect(b.get(consensusKey("double_chance", "draw_away", null))!.prob).toBeCloseTo(a.get(consensusKey("double_chance", "home_draw", null))!.prob, 10);
  });

  it("pairs totals by line and handicaps by mirrored line", () => {
    const ou = (v: number, sel: string, l: string) => price(v, { selection: sel, handicap: { value: l } });
    const hc = (v: number, who: string, l: string) => price(v, { eventParticipantId: who, handicap: { value: l } });
    const m = parseMarketOdds(
      body([
        row(1, "OVER_UNDER", [ou(1.9, "OVER", "2.5"), ou(1.9, "UNDER", "2.5"), ou(1.3, "OVER", "1.5")]),
        row(1, "ASIAN_HANDICAP", [hc(1.8, "H", "-1.5"), hc(2, "A", "1.5")]),
      ]),
      "football",
      false,
    );
    expect(m.get(consensusKey("total", "over", 2.5))!.prob).toBeCloseTo(0.5, 5);
    expect(m.has(consensusKey("total", "over", 1.5))).toBe(false);
    expect(m.get(consensusKey("handicap", "home", -1.5))!.prob).toBeGreaterThan(0.5);
    expect(m.get(consensusKey("handicap", "away", 1.5))!.prob).toBeLessThan(0.5);
  });

  it("uses overtime-inclusive markets in basketball only and survives a broken body", () => {
    const two = (scope: string) => body([row(1, "HOME_AWAY", [price(1.5, { eventParticipantId: "H" }), price(2.6, { eventParticipantId: "A" })], scope)]);
    expect(parseMarketOdds(two("FULL_TIME_OVER_TIME"), "basketball", false).size).toBe(2);
    expect(parseMarketOdds(two("FULL_TIME"), "basketball", false).size).toBe(0);
    expect(parseMarketOdds(two("FULL_TIME_OVER_TIME"), "hockey", false).size).toBe(0);
    expect(parseMarketOdds(null, "football", false).size).toBe(0);
    expect(parseMarketOdds({ data: {} }, "football", false).size).toBe(0);
  });
});
