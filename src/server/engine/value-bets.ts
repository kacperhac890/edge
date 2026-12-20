import type { Bookmaker, Market, Result, Selection } from "@/lib/domain";
import { consensusKey, type MarketConsensus } from "../providers/flashscore-odds";
import { MIN_MARKET_BOOKS, type Quote } from "./selection";

/**
 * Single bets on prices above the other bookmakers' fair price. No model and no
 * opinion on who wins: the only claim is that the price is too high. It runs as
 * a trial without money. Every find is frozen when published and later compared
 * with the market's fair price at kick-off, which tells far sooner than wins
 * and losses whether the prices really were too high.
 */

/** Lowest and highest accepted price × fair probability − 1. Above the cap odds are, as a rule, stale or misread. */
export const VALUE_MIN = 0;
export const VALUE_MAX = 0.1;
export const VALUE_ODDS_MIN = 1.2;
export const VALUE_ODDS_MAX = 6;
/** Bets with a kick-off price needed before the trial gives a verdict. Fixed in advance (2026-12-20). */
export const TRIAL_TARGET = 300;

export interface ValueBet {
  bookmaker: Bookmaker;
  market: Market;
  selection: Selection;
  line: number | null;
  price: number;
  fairProb: number;
  books: number;
  value: number;
}

/** The best-valued price of one event, or null. One bet per event: its markets win and lose together. */
export function findValueBet(quotes: Quote[], market: MarketConsensus | null | undefined, o: { asOf: Date; maxAgeMinutes: number; bookmakers: readonly Bookmaker[] }): ValueBet | null {
  if (!market) return null;
  let best: ValueBet | null = null;
  for (const q of quotes) {
    if (!q.available || !o.bookmakers.includes(q.bookmaker) || q.price < VALUE_ODDS_MIN || q.price > VALUE_ODDS_MAX) continue;
    if ((o.asOf.getTime() - new Date(q.lastUpdate).getTime()) / 60000 > o.maxAgeMinutes) continue;
    const view = market.get(consensusKey(q.market, q.selection, q.line));
    if (!view || view.books < MIN_MARKET_BOOKS) continue;
    const value = q.price * view.prob - 1;
    if (value < VALUE_MIN || value > VALUE_MAX || (best && value <= best.value)) continue;
    best = { bookmaker: q.bookmaker, market: q.market, selection: q.selection, line: q.line, price: q.price, fairProb: view.prob, books: view.books, value };
  }
  return best;
}

export interface TrialBet {
  price: number;
  result: Result;
  closingProb: number | null;
}

export interface Trial {
  found: number;
  settled: number;
  won: number;
  /** Profit per unit staked at equal stakes, without tax. */
  roi: number | null;
  /** Bets with a known kick-off fair price. */
  closed: number;
  /** Mean value against the kick-off fair price with its 95% interval. */
  closing: { mean: number; lo: number; hi: number } | null;
  verdict: "collecting" | "passed" | "failed";
}

export function valueTrial(bets: TrialBet[]): Trial {
  const graded = bets.filter((b) => b.result === "WIN" || b.result === "LOSS" || b.result === "VOID");
  const profit = graded.reduce((a, b) => a + (b.result === "WIN" ? b.price - 1 : b.result === "LOSS" ? -1 : 0), 0);
  const v = bets.filter((b) => b.closingProb != null).map((b) => b.price * b.closingProb! - 1);
  const mean = v.reduce((a, x) => a + x, 0) / (v.length || 1);
  const se = v.length > 1 ? Math.sqrt(v.reduce((a, x) => a + (x - mean) ** 2, 0) / (v.length - 1) / v.length) : 0;
  const closing = v.length > 1 ? { mean, lo: mean - 1.96 * se, hi: mean + 1.96 * se } : null;
  return {
    found: bets.length,
    settled: graded.length,
    won: graded.filter((b) => b.result === "WIN").length,
    roi: graded.length ? profit / graded.length : null,
    closed: v.length,
    closing,
    verdict: v.length < TRIAL_TARGET || !closing ? "collecting" : closing.lo > 0 ? "passed" : "failed",
  };
}
