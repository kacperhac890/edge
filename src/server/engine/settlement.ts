import type { Market, Result, Selection } from "@/lib/domain";
import type { FinalResult } from "../providers/types";

/**
 * Grades a single pick against an official final result. Cancelled or
 * postponed events, retirements and exact integer-line pushes are VOID.
 */
export function settlePick(market: Market, selection: Selection, line: number | null, res: FinalResult): Result {
  if (res.status === "cancelled" || res.status === "postponed") return "VOID";
  if (res.status !== "finished") return "PENDING";
  if (res.detail.retired) return "VOID";
  const h = res.home;
  const a = res.away;
  const cmp = (x: number, y: number): Result => (x > y ? "WIN" : x < y ? "LOSS" : "VOID");
  switch (market) {
    case "match_winner":
      if (selection === "home") return h > a ? "WIN" : "LOSS";
      if (selection === "away") return a > h ? "WIN" : "LOSS";
      if (selection === "draw") return h === a ? "WIN" : "LOSS";
      return "VOID";
    case "double_chance":
      if (selection === "home_draw") return h >= a ? "WIN" : "LOSS";
      if (selection === "draw_away") return a >= h ? "WIN" : "LOSS";
      if (selection === "home_away") return h !== a ? "WIN" : "LOSS";
      return "VOID";
    case "draw_no_bet":
      if (h === a) return "VOID";
      if (selection === "home") return h > a ? "WIN" : "LOSS";
      return a > h ? "WIN" : "LOSS";
    case "total":
      if (line == null) return "VOID";
      return selection === "over" ? cmp(h + a, line) : cmp(line, h + a);
    case "handicap":
      if (line == null) return "VOID";
      return selection === "home" ? cmp(h + line, a) : cmp(a + line, h);
    case "btts": {
      const both = h > 0 && a > 0;
      return (selection === "yes") === both ? "WIN" : "LOSS";
    }
    case "win_a_set":
      if (selection === "home") return h > 0 ? "WIN" : "LOSS";
      return a > 0 ? "WIN" : "LOSS";
  }
}

/** A coupon wins only if every non-void leg wins; void legs count as 1.00. */
export function settleCoupon(legs: Result[]): Result {
  if (legs.some((r) => r === "LOSS")) return "LOSS";
  if (legs.some((r) => r === "PENDING")) return "PENDING";
  if (legs.every((r) => r === "VOID")) return "VOID";
  return "WIN";
}
