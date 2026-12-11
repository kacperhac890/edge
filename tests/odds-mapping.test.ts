import { describe, expect, it } from "vitest";
import { mapArbOutcome } from "@/server/providers/odds";

describe("bookmaker market mapping", () => {
  const H = "Legia Warszawa";
  const A = "Lech Poznań";

  it("1X2 by code and by team name", () => {
    expect(mapArbOutcome("1x2", { name: "1" }, H, A)).toEqual({ market: "match_winner", selection: "home", line: null });
    expect(mapArbOutcome("h2h", { name: "Lech Poznan" }, H, A)).toEqual({ market: "match_winner", selection: "away", line: null });
    expect(mapArbOutcome("1x2", { name: "X" }, H, A)?.selection).toBe("draw");
  });

  it("double chance, totals and BTTS", () => {
    expect(mapArbOutcome("double_chance", { name: "1X" }, H, A)).toEqual({ market: "double_chance", selection: "home_draw", line: null });
    expect(mapArbOutcome("totals|2.5", { name: "Under" }, H, A)).toEqual({ market: "total", selection: "under", line: 2.5 });
    expect(mapArbOutcome("btts", { name: "Tak" }, H, A)).toEqual({ market: "btts", selection: "yes", line: null });
  });

  it("handicap: the key carries the home line, the away side gets the mirror", () => {
    expect(mapArbOutcome("spreads|-1.5", { name: "1" }, H, A)).toEqual({ market: "handicap", selection: "home", line: -1.5 });
    expect(mapArbOutcome("spreads|-1.5", { name: "2" }, H, A)).toEqual({ market: "handicap", selection: "away", line: 1.5 });
  });

  it("unknown markets and unmatched names are dropped, never guessed", () => {
    expect(mapArbOutcome("corners", { name: "Over" }, H, A)).toBeNull();
    expect(mapArbOutcome("h2h", { name: "Wisła Kraków" }, H, A)).toBeNull();
    expect(mapArbOutcome("totals", { name: "Over" }, H, A)).toBeNull();
  });
});
