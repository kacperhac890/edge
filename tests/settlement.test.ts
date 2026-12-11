import { describe, expect, it } from "vitest";
import { settleCoupon, settlePick } from "@/server/engine/settlement";
import type { FinalResult } from "@/server/providers/types";

const fin = (home: number, away: number, detail: FinalResult["detail"] = {}): FinalResult => ({ status: "finished", home, away, detail, label: `${home}:${away}` });

describe("settlePick", () => {
  it("match winner and double chance", () => {
    expect(settlePick("match_winner", "home", null, fin(2, 1))).toBe("WIN");
    expect(settlePick("match_winner", "home", null, fin(1, 1))).toBe("LOSS");
    expect(settlePick("double_chance", "home_draw", null, fin(1, 1))).toBe("WIN");
    expect(settlePick("double_chance", "draw_away", null, fin(2, 0))).toBe("LOSS");
  });

  it("draw no bet refunds a draw", () => {
    expect(settlePick("draw_no_bet", "away", null, fin(0, 0))).toBe("VOID");
    expect(settlePick("draw_no_bet", "away", null, fin(0, 1))).toBe("WIN");
  });

  it("totals and handicaps with integer pushes", () => {
    expect(settlePick("total", "over", 2.5, fin(2, 1))).toBe("WIN");
    expect(settlePick("total", "under", 3, fin(2, 1))).toBe("VOID");
    expect(settlePick("total", "under", 2.5, fin(2, 1))).toBe("LOSS");
    expect(settlePick("handicap", "home", -1.5, fin(3, 1))).toBe("WIN");
    expect(settlePick("handicap", "home", -2, fin(3, 1))).toBe("VOID");
    expect(settlePick("handicap", "away", 1.5, fin(3, 2))).toBe("WIN");
  });

  it("cancelled, postponed, retired and unfinished events", () => {
    expect(settlePick("match_winner", "home", null, { ...fin(0, 0), status: "cancelled" })).toBe("VOID");
    expect(settlePick("match_winner", "home", null, { ...fin(0, 0), status: "postponed" })).toBe("VOID");
    expect(settlePick("win_a_set", "away", null, fin(2, 0, { retired: true }))).toBe("VOID");
    expect(settlePick("match_winner", "home", null, { ...fin(1, 0), status: "live" })).toBe("PENDING");
  });
});

describe("settleCoupon", () => {
  it("any loss loses, pending waits, all void refunds", () => {
    expect(settleCoupon(["WIN", "LOSS", "PENDING"])).toBe("LOSS");
    expect(settleCoupon(["WIN", "PENDING"])).toBe("PENDING");
    expect(settleCoupon(["VOID", "VOID"])).toBe("VOID");
    expect(settleCoupon(["WIN", "VOID", "WIN"])).toBe("WIN");
  });
});
