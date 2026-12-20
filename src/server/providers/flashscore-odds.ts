import type { Market, Selection, Sport } from "@/lib/domain";
import { devigPower } from "../engine/math";

/**
 * Fair probabilities of OTHER bookmakers for one match, from the odds
 * comparison Flashscore shows next to it (Polish books: STS, Fortuna, Superbet,
 * Betfan, LV BET). Used only to check Betclic's price, never as an offer: the
 * coupon is always priced and placed at Betclic.
 *
 * Each book's complete market is de-vigged on its own, then the median across
 * books is taken. Markets whose rules differ from Betclic's (overtime, scope)
 * are skipped rather than approximated.
 */

export interface MarketView {
  /** Median margin-free probability across the other bookmakers. */
  prob: number;
  books: number;
}
/** Keyed `market|selection|line`, like the engine's own quote key. */
export type MarketConsensus = Map<string, MarketView>;

export const consensusKey = (market: Market, selection: Selection, line: number | null) => `${market}|${selection}|${line ?? ""}`;

interface RawOdd {
  eventParticipantId?: string | null;
  value?: string | null;
  active?: boolean;
  handicap?: { value?: string | null } | null;
  selection?: string | null;
  bothTeamsToScore?: boolean | null;
}
interface RawRow {
  bookmakerId?: number;
  bettingType?: string;
  bettingScope?: string;
  odds?: RawOdd[];
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Betclic grades these including overtime; everything else on regulation time. */
const WITH_OVERTIME: Sport[] = ["basketball", "baseball"];
const THREE_WAY: Sport[] = ["football", "hockey", "handball", "rugby"];

/** `finished`: after kick-off Flashscore marks the last prices inactive; they are then the closing ones. */
export function parseMarketOdds(body: unknown, sport: Sport, swapped: boolean, finished = false): MarketConsensus {
  const root = (body as { data?: { findOddsByEventId?: { odds?: RawRow[]; settings?: { bookmakers?: Array<{ bookmaker?: { id?: number; name?: string } }> } } } } | null)?.data?.findOddsByEventId;
  const out: MarketConsensus = new Map();
  if (!Array.isArray(root?.odds)) return out;
  const own = new Set((root.settings?.bookmakers ?? []).filter((b) => /betclic/i.test(b.bookmaker?.name ?? "")).map((b) => b.bookmaker?.id));
  const scope = WITH_OVERTIME.includes(sport) ? "FULL_TIME_OVER_TIME" : "FULL_TIME";
  const [first, second]: ["home" | "away", "home" | "away"] = swapped ? ["away", "home"] : ["home", "away"];

  const seen = new Map<string, Map<number, number>>();
  const add = (book: number, market: Market, selection: Selection, line: number | null, p: number) => {
    const k = consensusKey(market, selection, line);
    if (!seen.has(k)) seen.set(k, new Map());
    if (!seen.get(k)!.has(book)) seen.get(k)!.set(book, p);
  };

  for (const row of root.odds) {
    const book = row.bookmakerId;
    if (book == null || own.has(book) || row.bettingScope !== scope || !Array.isArray(row.odds)) continue;
    const odds = row.odds
      .filter((o) => finished || o.active !== false)
      .map((o) => ({ who: o.eventParticipantId ?? null, price: Number(o.value), line: o.handicap?.value == null ? null : Number(o.handicap.value), selection: o.selection ?? null, yes: o.bothTeamsToScore ?? null }))
      .filter((o) => Number.isFinite(o.price) && o.price > 1);

    if (row.bettingType === "HOME_DRAW_AWAY" && THREE_WAY.includes(sport)) {
      // Participants come in fixture order (home, away); the draw has no participant.
      const sides = odds.filter((o) => o.who);
      const draw = odds.find((o) => !o.who);
      if (sides.length !== 2 || !draw) continue;
      const [a, b, d] = devigPower([sides[0].price, sides[1].price, draw.price]);
      add(book, "match_winner", first, null, a);
      add(book, "match_winner", second, null, b);
      add(book, "match_winner", "draw", null, d);
      const home = swapped ? b : a;
      const away = swapped ? a : b;
      add(book, "double_chance", "home_draw", null, home + d);
      add(book, "double_chance", "draw_away", null, away + d);
      add(book, "double_chance", "home_away", null, home + away);
      add(book, "draw_no_bet", "home", null, home / (home + away));
      add(book, "draw_no_bet", "away", null, away / (home + away));
    } else if (row.bettingType === "HOME_AWAY" && !THREE_WAY.includes(sport)) {
      if (odds.length !== 2 || odds.some((o) => !o.who)) continue;
      const [a, b] = devigPower([odds[0].price, odds[1].price]);
      add(book, "match_winner", first, null, a);
      add(book, "match_winner", second, null, b);
    } else if (row.bettingType === "BOTH_TEAMS_TO_SCORE") {
      const yes = odds.find((o) => o.yes === true);
      const no = odds.find((o) => o.yes === false);
      if (!yes || !no) continue;
      const [y, n] = devigPower([yes.price, no.price]);
      add(book, "btts", "yes", null, y);
      add(book, "btts", "no", null, n);
    } else if (row.bettingType === "OVER_UNDER") {
      for (const over of odds.filter((o) => o.selection === "OVER" && o.line != null)) {
        const under = odds.find((o) => o.selection === "UNDER" && o.line === over.line);
        if (!under) continue;
        const [o, u] = devigPower([over.price, under.price]);
        add(book, "total", "over", over.line, o);
        add(book, "total", "under", over.line, u);
      }
    } else if (row.bettingType === "ASIAN_HANDICAP") {
      const ids = [...new Set(odds.map((o) => o.who))];
      if (ids.length !== 2 || ids.includes(null)) continue;
      for (const x of odds.filter((o) => o.who === ids[0] && o.line != null)) {
        const y = odds.find((o) => o.who === ids[1] && o.line === -x.line!);
        if (!y) continue;
        const [a, b] = devigPower([x.price, y.price]);
        add(book, "handicap", first, x.line, a);
        add(book, "handicap", second, y.line, b);
      }
    }
  }
  for (const [k, books] of seen) out.set(k, { prob: median([...books.values()]), books: books.size });
  return out;
}
