import { describe, expect, it } from "vitest";
import { derivedMetrics, parsePeriodScores, XG_PER_SHOT_OFF, XG_PER_SHOT_ON, type FsStat } from "@/server/providers/flashscore-proto";
import { totalLineFacts } from "@/server/engine/selection";
import type { EventDossier, SideDossier } from "@/server/providers/types";

const st = (name: string, home: number, away: number): FsStat => ({ name, home, away });

describe("Flashscore per-period scores (df_sur)", () => {
  it("reads set scores in order", () => {
    // Body captured from df_sur_1_fyWH1Uel (volleyball, 3:0).
    const body = "AC÷3¬BA÷25¬BB÷13¬~BC÷25¬BD÷15¬~BE÷25¬BF÷20¬~A1÷¬~";
    expect(parsePeriodScores(body)).toEqual([
      [25, 13],
      [25, 15],
      [25, 20],
    ]);
  });
  it("empty body → no periods", () => {
    expect(parsePeriodScores("")).toEqual([]);
  });
});

describe("derived model inputs", () => {
  it("volleyball: share of rally points won, from either side", () => {
    const periods: Array<[number, number]> = [
      [25, 13],
      [25, 15],
      [25, 20],
    ];
    const home = derivedMetrics("volleyball", [], periods, true, 3, 0);
    const away = derivedMetrics("volleyball", [], periods, false, 0, 3);
    expect(home.points_won_pct).toBeCloseTo(75 / 123, 6);
    expect(home.points_won_pct! + away.points_won_pct!).toBeCloseTo(1, 9);
  });

  it("basketball: possessions, pace and ratings from the box score", () => {
    // Elbasani 93 – 101 PBC Flamurtari (Albania Superliga), Flashscore box score.
    const stats = [
      st("Field goals attempts", 84, 85),
      st("Field goals made", 41, 41),
      st("3-point field goals made", 4, 8),
      st("Free throws attempts", 13, 15),
      st("Offensive rebounds", 18, 14),
      st("Turnovers", 17, 10),
    ];
    const m = derivedMetrics("basketball", stats, [], true, 93, 101);
    const possH = 84 - 18 + 17 + 0.44 * 13;
    const possA = 85 - 14 + 10 + 0.44 * 15;
    const pace = (possH + possA) / 2;
    expect(m.pace).toBeCloseTo(pace, 6);
    expect(m.ortg).toBeCloseTo((100 * 93) / pace, 6);
    expect(m.drtg).toBeCloseTo((100 * 101) / pace, 6);
    expect(m.efg).toBeCloseTo((41 + 0.5 * 4) / 84, 6);
  });

  it("football: xG is estimated from shots only when the provider has none, and flagged", () => {
    const shots = [st("Total shots", 12, 7), st("Shots on target", 5, 2)];
    const m = derivedMetrics("football", shots, [], false, 1, 2);
    expect(m.xg_for).toBeCloseTo(XG_PER_SHOT_OFF * 5 + XG_PER_SHOT_ON * 2, 9);
    expect(m.xg_against).toBeCloseTo(XG_PER_SHOT_OFF * 7 + XG_PER_SHOT_ON * 5, 9);
    expect(m.xg_estimated).toBe(1);
    const withXg = derivedMetrics("football", [...shots, st("Expected goals (xG)", 1.4, 0.6)], [], true, 2, 1);
    expect(withXg.xg_for).toBeUndefined();
  });

  it("no source numbers → no derived numbers", () => {
    expect(derivedMetrics("basketball", [], [], true, 80, 70)).toEqual({});
    expect(derivedMetrics("hockey", [st("Shots on Goal", 2, 1)], [], true, 1, 0)).toEqual({});
  });
});

describe("over/under arguments from scoring history", () => {
  const side = (totals: Array<[number, number]>, gf: number, ga: number): SideDossier => ({
    recent: totals.map(([s, c], i) => ({ date: `2026-12-0${i + 1}T18:00:00Z`, opponent: "X", opponentStrength: 0.5, home: true, scored: s, conceded: c })),
    metrics: { goals_for: gf, goals_against: ga },
    sample: 14,
    rating: null,
    absences: null,
    restDays: 4,
    matchesLast14d: 3,
    standing: null,
  });
  const dossier = (home: SideDossier, away: SideDossier): EventDossier => ({
    sport: "football",
    home,
    away,
    h2h: null,
    lineups: { status: "unknown", updatedAt: null },
    context: { neutralVenue: false, importance: "unknown", stage: null, surface: null, bestOf: null, weather: null, leagueAvg: null, format: null },
    sources: ["test"],
    fetchedAt: "2026-12-11T08:00:00Z",
  });

  it("high-scoring teams argue for the over, with the counts in the text", () => {
    const hi: Array<[number, number]> = [[3, 1], [2, 2], [4, 0], [1, 2], [3, 3], [0, 1]];
    const facts = totalLineFacts(dossier(side(hi, 2.1, 1.4), side(hi, 1.9, 1.6)), 2.5, { home: "A", away: "B" });
    const tot = facts.filter((f) => f.id.startsWith("tot-"));
    expect(tot.length).toBeGreaterThanOrEqual(3);
    expect(tot.every((f) => f.lean === "over")).toBe(true);
    expect(facts.find((f) => f.id === "tot-home")!.text).toContain("5 z 6");
  });

  it("a line off the scale of the recorded scores gives no facts", () => {
    const sets: Array<[number, number]> = [[3, 1], [3, 0], [2, 3], [3, 2], [1, 3]];
    expect(totalLineFacts(dossier(side(sets, 2, 1.5), side(sets, 2, 1.5)), 180.5, { home: "A", away: "B" })).toEqual([]);
  });
});
