import {
  type Bookmaker,
  type Confidence,
  type Market,
  type RejectionCode,
  type Selection,
  type Stage,
} from "@/lib/domain";
import type { Settings } from "@/lib/settings-schema";
import type { EventDossier } from "../providers/types";
import type { DataCoverage } from "./coverage";
import { analyseContext, type ContextResult, type Fact, type Lean } from "./context";
import { clamp, devigPower, logit, sigmoid } from "./math";
import { runModel, type ModelOutput } from "./models";
import { consensusKey, type MarketConsensus } from "../providers/flashscore-odds";

/**
 * Three-stage selection:
 *   1. Prefilter — price window, bookmaker availability, freshness, timing, data.
 *   2. Risk      — model + context; hard vetoes (lineups, absences, volatility,
 *                  market disagreement, value).
 *   3. Quality   — HIGH / MODERATE / LOW from evidence, not from the price.
 * Nothing here invents a probability: the model output is blended with the
 * de-vigged market and reported as an estimate with its inputs.
 */

/**
 * Weight of the sport model against the market. Graded on 1410 finished events
 * (12–17 Dec 2026) any weight above ~0.1 made the probability worse, so the
 * model only nudges it; its job is to veto picks the statistics contradict.
 */
export const MODEL_WEIGHT = 0.1;
/** Other bookmakers that must price a selection before it can be HIGH. */
export const MIN_MARKET_BOOKS = 3;
/**
 * Betclic's price against the other books' fair probability (price × p − 1).
 * Below the floor the price is simply poor; above the cap it is, as a rule, not
 * a bargain but stale or misread odds (such picks lost 10–23% in the same test).
 */
export const MARKET_VALUE_MIN = -0.03;
export const MARKET_VALUE_MAX = 0.07;

export interface Quote {
  bookmaker: Bookmaker;
  market: Market;
  selection: Selection;
  line: number | null;
  price: number;
  available: boolean;
  lastUpdate: string;
}

export interface EventInput {
  id: string;
  sport: EventDossier["sport"];
  homeName: string;
  awayName: string;
  competitionId: string;
  competitionName: string;
  tier: number | null;
  isFriendly: boolean;
  startTime: string;
  status: string;
}

export interface Offer {
  bookmaker: Bookmaker;
  price: number;
  lastUpdate: string;
  ageMin: number;
}

export interface Candidate {
  market: Market;
  selection: Selection;
  line: number | null;
  offers: Offer[];
  bestPrice: number;
  bestBookmaker: Bookmaker;
  modelWin: number | null;
  push: number;
  marketProb: number | null;
  blended: number | null;
  ev: number | null;
  /**
   * Edge over the fair (margin-free) price: EV plus the bookmaker's cut on this
   * selection. With one bookmaker every short price carries its ~5–9% margin,
   * so EV alone measures the bookmaker; the edge measures the analysis.
   */
  edge: number | null;
  /** The bookmaker's cut on this selection: 1 − price × fair probability. */
  margin: number | null;
  inRange: boolean;
  /** Other bookmakers behind `marketProb` (absent = only the offering book's own odds). */
  marketBooks?: number;
  note?: string;
}

export interface AnalysisDetail {
  facts: Fact[];
  supporting: string[];
  risks: string[];
  alternatives: Candidate[];
  offers: Offer[];
  expected: ModelOutput["expected"];
  method: string | null;
  qualityNotes: string[];
  missing: string[];
  form: ContextResult["form"] | null;
  freshness: { oddsAgeMin: number | null; dossierAgeH: number | null };
  reasons: string[];
  /** Which tier of the sport model priced the event (null = no model). */
  modelTier?: "full" | "results" | null;
  /** Item-by-item data completeness and the sources asked (attached by the pipeline). */
  coverage?: DataCoverage;
  /**
   * Set when the event was analysed in the short-coupon price window (higher
   * prices, 2–3 legs) instead of the standard one. Attached by the pipeline.
   */
  window?: "short";
}

export interface AnalysisResult {
  stage: Stage;
  confidence: Confidence;
  rejectionCodes: RejectionCode[];
  dataQuality: number;
  pick: null | {
    market: Market;
    selection: Selection;
    line: number | null;
    bookmaker: Bookmaker;
    price: number;
  };
  modelProb: number | null;
  marketProb: number | null;
  blendedProb: number | null;
  ev: number | null;
  detail: AnalysisDetail;
}

const emptyDetail = (): AnalysisDetail => ({
  facts: [],
  supporting: [],
  risks: [],
  alternatives: [],
  offers: [],
  expected: [],
  method: null,
  qualityNotes: [],
  missing: [],
  form: null,
  freshness: { oddsAgeMin: null, dossierAgeH: null },
  reasons: [],
});

function reject(stage: Stage, codes: RejectionCode[], detail: AnalysisDetail, dataQuality = 0): AnalysisResult {
  return {
    stage,
    confidence: "REJECTED",
    rejectionCodes: codes,
    dataQuality,
    pick: null,
    modelProb: null,
    marketProb: null,
    blendedProb: null,
    ev: null,
    detail,
  };
}

const key = (q: { market: string; selection: string; line: number | null }) => `${q.market}|${q.selection}|${q.line ?? ""}`;

/** Fair (de-vigged) probability for one selection at one bookmaker. */
export function fairProbability(quotes: Quote[], bookmaker: Bookmaker, target: Quote): number | null {
  const at = quotes.filter((q) => q.bookmaker === bookmaker && q.available);
  const find = (m: Market, s: Selection, line: number | null = null) =>
    at.find((q) => q.market === m && q.selection === s && (q.line ?? null) === line);

  const fromSet = (set: Array<Quote | undefined>, idx: number) => {
    if (set.some((q) => !q)) return null;
    return devigPower(set.map((q) => q!.price))[idx];
  };

  switch (target.market) {
    case "match_winner": {
      const h = find("match_winner", "home");
      const d = find("match_winner", "draw");
      const a = find("match_winner", "away");
      const set = d ? [h, d, a] : [h, a];
      const idx = set.findIndex((q) => q?.selection === target.selection);
      return idx >= 0 ? fromSet(set, idx) : null;
    }
    case "double_chance": {
      const h = find("match_winner", "home");
      const d = find("match_winner", "draw");
      const a = find("match_winner", "away");
      if (!h || !d || !a) break;
      const [ph, pd, pa] = devigPower([h.price, d.price, a.price]);
      return target.selection === "home_draw" ? ph + pd : target.selection === "draw_away" ? pd + pa : ph + pa;
    }
    case "draw_no_bet": {
      const h = find("match_winner", "home");
      const d = find("match_winner", "draw");
      const a = find("match_winner", "away");
      if (!h || !d || !a) break;
      const [ph, , pa] = devigPower([h.price, d.price, a.price]);
      return target.selection === "home" ? ph / (ph + pa) : pa / (ph + pa);
    }
    case "total": {
      const o = find("total", "over", target.line);
      const u = find("total", "under", target.line);
      return fromSet([o, u], target.selection === "over" ? 0 : 1);
    }
    case "handicap": {
      const opp = target.selection === "home" ? "away" : "home";
      const other = find("handicap", opp, target.line == null ? null : -target.line);
      return fromSet([target, other], 0);
    }
    case "btts": {
      const y = find("btts", "yes");
      const n = find("btts", "no");
      return fromSet([y, n], target.selection === "yes" ? 0 : 1);
    }
    case "win_a_set": {
      // Complement: opponent wins in straight sets — rarely quoted; fall back below.
      break;
    }
  }
  // Fallback: proportional removal of a typical 6% margin on a lone price.
  return clamp((1 / target.price) / 1.06, 0.01, 0.99);
}

function median(xs: number[]) {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Which side of the event a selection backs, for matching facts. */
export function pickLean(market: Market, selection: Selection): Lean {
  if (market === "total") return selection === "over" ? "over" : "under";
  if (market === "btts") return selection === "yes" ? "over" : "under";
  if (selection === "home" || selection === "home_draw") return "home";
  if (selection === "away" || selection === "draw_away") return "away";
  return "neutral";
}

const opposite = (l: Lean): Lean =>
  l === "home" ? "away" : l === "away" ? "home" : l === "over" ? "under" : l === "under" ? "over" : "neutral";

export function analyseEvent(
  ev: EventInput,
  dossier: EventDossier | null,
  quotes: Quote[],
  settings: Settings,
  asOf: Date,
  /** Why there is no dossier, when there is none: no source had data, or linking failed. */
  link?: { matchingError: boolean; summary: string },
  /** Fair probabilities of other bookmakers; undefined = never asked, null = asked without result. */
  market?: MarketConsensus | null,
): AnalysisResult {
  const detail = emptyDetail();
  const minutesToStart = (new Date(ev.startTime).getTime() - asOf.getTime()) / 60000;

  // ───────────── Stage 1: prefilter ─────────────
  if (!settings.enabledSports.includes(ev.sport)) return reject("prefilter", ["SPORT_DISABLED"], detail);
  if (ev.status !== "scheduled" || minutesToStart <= 0) return reject("prefilter", ["ALREADY_STARTED"], detail);
  if (minutesToStart < settings.minMinutesToStart) return reject("prefilter", ["STARTS_TOO_SOON"], detail);
  if (ev.isFriendly) return reject("prefilter", ["FRIENDLY"], detail);

  const usable = quotes.filter((q) => q.available && settings.enabledBookmakers.includes(q.bookmaker));
  const ageMin = (q: Quote) => (asOf.getTime() - new Date(q.lastUpdate).getTime()) / 60000;
  const inWindow = usable.filter((q) => q.price >= settings.legOddsMin - 1e-9 && q.price <= settings.legOddsMax + 1e-9);
  if (inWindow.length === 0) {
    detail.reasons.push("Żaden obsługiwany bukmacher nie oferuje rynku w przedziale kursowym.");
    return reject("prefilter", ["NO_ODDS_IN_RANGE"], detail);
  }
  const fresh = inWindow.filter((q) => ageMin(q) <= settings.maxOddsAgeMinutes);
  if (fresh.length === 0) {
    detail.freshness.oddsAgeMin = Math.min(...inWindow.map(ageMin));
    detail.reasons.push(`Najświeższy kurs w przedziale ma ${Math.round(detail.freshness.oddsAgeMin)} min (limit ${settings.maxOddsAgeMinutes} min).`);
    return reject("prefilter", ["ODDS_STALE"], detail);
  }
  if (!dossier) {
    if (link?.matchingError) {
      detail.reasons.push("Wydarzenie nie zostało jednoznacznie odnalezione u dostawców statystyk — dane nie zostały przypisane, aby nie pomylić meczów.");
      if (link.summary) detail.reasons.push(link.summary);
      return reject("prefilter", ["DATA_MATCHING_ERROR"], detail);
    }
    detail.reasons.push("Żadne ze sprawdzonych źródeł statystyk nie dostarczyło danych dla tego wydarzenia.");
    if (link?.summary) detail.reasons.push(link.summary);
    return reject("prefilter", ["INSUFFICIENT_STATS"], detail);
  }
  detail.freshness.dossierAgeH = (asOf.getTime() - new Date(dossier.fetchedAt).getTime()) / 36e5;

  // ───────────── Stage 2: model + context + risk ─────────────
  const ctx = analyseContext(dossier, { home: ev.homeName, away: ev.awayName }, ev.startTime, asOf, ev.tier);
  detail.facts = ctx.facts;
  detail.qualityNotes = ctx.qualityNotes;
  detail.missing = ctx.missing;
  detail.form = ctx.form;
  const model = runModel(dossier, ctx.adjust);
  if (!model) {
    detail.reasons.push("Brak kompletu statystyk wymaganych przez model tej dyscypliny.");
    return reject("risk", ["INSUFFICIENT_STATS"], detail, ctx.dataQuality * 0.5);
  }
  detail.expected = model.expected;
  detail.method = model.method;
  detail.modelTier = model.tier ?? "full";
  if (model.tier === "results") {
    // Partial data is analysed, not hidden: the thinner picture is a named risk.
    const f: Fact = {
      id: "data-partial",
      topic: "missing",
      lean: "neutral",
      weight: 0.3,
      severity: "amber",
      unknown: true,
      title: "Analiza na danych częściowych",
      text: "Model opiera się wyłącznie na wynikach (zdobyte i stracone, ważone siłą rywali) — dostawcy nie publikują dla tej rozgrywki zaawansowanych statystyk, których wymaga pełny model.",
      values: [],
      source: "coverage",
    };
    ctx.facts.push(f);
    detail.facts = ctx.facts;
  }
  const dataQuality = clamp(ctx.dataQuality * (0.6 + 0.4 * model.coverage), 0, 1);
  if (dataQuality < 0.5) {
    detail.reasons.push(`Jakość danych ${Math.round(dataQuality * 100)}% — poniżej progu analizy.`);
    return reject("risk", ["LOW_DATA_QUALITY"], detail, dataQuality);
  }

  // Price every distinct selection that has an in-range, fresh offer, plus
  // a few out-of-range alternatives for the "why this market" comparison.
  const groups = new Map<string, Quote[]>();
  for (const q of usable) {
    const k = key(q);
    groups.set(k, [...(groups.get(k) ?? []), q]);
  }
  const weight = MODEL_WEIGHT * dataQuality;
  const candidates: Candidate[] = [];
  for (const [, qs] of groups) {
    const ref = qs[0];
    const offers: Offer[] = qs
      .filter((q) => ageMin(q) <= settings.maxOddsAgeMinutes)
      .map((q) => ({ bookmaker: q.bookmaker, price: q.price, lastUpdate: q.lastUpdate, ageMin: Math.round(ageMin(q)) }))
      .sort((a, b) => b.price - a.price);
    if (offers.length === 0) continue;
    const inRangeOffers = offers.filter((o) => o.price >= settings.legOddsMin - 1e-9 && o.price <= settings.legOddsMax + 1e-9);
    const best = (inRangeOffers[0] ?? offers[0]);
    const outcome = model.price(ref.market, ref.selection, ref.line);
    const fairs = qs
      .map((q) => fairProbability(usable, q.bookmaker, q))
      .filter((p): p is number => p != null);
    const view = market?.get(consensusKey(ref.market, ref.selection, ref.line));
    const others = view && view.books >= MIN_MARKET_BOOKS ? view : null;
    // Several books in the odds feed itself already form a market of their own.
    const marketBooks = others?.books ?? (fairs.length >= MIN_MARKET_BOOKS ? fairs.length : undefined);
    const marketProb = others ? others.prob : fairs.length ? median(fairs) : null;
    let blended: number | null = null;
    let evv: number | null = null;
    if (outcome) {
      const condModel = outcome.win / Math.max(1e-6, 1 - outcome.push);
      const mp = marketProb ?? condModel;
      const b = sigmoid(weight * logit(condModel) + (1 - weight) * logit(mp));
      blended = b;
      evv = b * (1 - outcome.push) * best.price + outcome.push - 1;
    }
    const margin = marketProb != null ? 1 - best.price * marketProb : null;
    candidates.push({
      market: ref.market,
      selection: ref.selection,
      line: ref.line,
      offers: inRangeOffers.length ? inRangeOffers : offers.slice(0, 3),
      bestPrice: best.price,
      bestBookmaker: best.bookmaker,
      modelWin: outcome ? outcome.win / Math.max(1e-6, 1 - outcome.push) : null,
      push: outcome?.push ?? 0,
      marketProb,
      blended,
      ev: evv,
      edge: evv != null ? evv + (margin ?? 0) : null,
      margin,
      inRange: inRangeOffers.length > 0,
      ...(marketBooks ? { marketBooks } : {}),
      note: outcome ? undefined : "Model nie wycenia tego rynku",
    });
  }

  const priced = candidates.filter((c) => c.inRange && c.ev != null && c.modelWin != null);
  detail.alternatives = candidates
    .filter((c) => c.ev != null)
    .sort((a, b) => (b.blended ?? 0) - (a.blended ?? 0))
    .slice(0, 8);
  if (priced.length === 0) {
    detail.reasons.push("Rynki w przedziale kursowym nie są wyceniane przez model tej dyscypliny.");
    return reject("risk", ["NO_MODEL"], detail, dataQuality);
  }

  // Choose: a price the market confirms, then one the statistics argue for, then highest EV.
  const confirmed = (c: Candidate) => {
    if (!c.marketBooks || c.marketProb == null) return false;
    const v = c.bestPrice * c.marketProb - 1;
    return v >= MARKET_VALUE_MIN - 1e-9 && v <= MARKET_VALUE_MAX + 1e-9;
  };
  const agreesWith = (c: Candidate) => c.modelWin! >= (c.marketProb ?? 0) - 0.02;
  const argued = (c: Candidate) => {
    const l = pickLean(c.market, c.selection);
    if (l === "neutral") return false;
    const own = c.market === "total" && c.line != null ? totalLineFacts(dossier, c.line, { home: ev.homeName, away: ev.awayName }) : [];
    const fs = [...ctx.facts, ...own].filter((f) => f.lean === l && f.weight >= 0.12);
    return fs.length >= 3 && fs.reduce((a, f) => a + f.weight, 0) >= 1;
  };
  // An event is judged by its best complete pick, not written off because a
  // marginally better-priced one lacks arguments. The bar itself is below.
  const rank = new Map(priced.map((c) => [c, (confirmed(c) ? 2 : 0) + (confirmed(c) && agreesWith(c) && argued(c) ? 1 : 0)]));
  priced.sort((a, b) => rank.get(b)! - rank.get(a)! || b.ev! - a.ev! || b.blended! - a.blended!);
  const best = priced[0];
  const lean = pickLean(best.market, best.selection);
  detail.offers = best.offers;
  detail.freshness.oddsAgeMin = Math.min(...best.offers.map((o) => o.ageMin));

  // Totals are argued by scoring history against this exact line, not by who is stronger.
  if (best.market === "total" && best.line != null) {
    ctx.facts.push(...totalLineFacts(dossier, best.line, { home: ev.homeName, away: ev.awayName }));
    detail.facts = ctx.facts;
  }
  if (best.marketBooks && best.marketProb != null) {
    const v = best.bestPrice * best.marketProb - 1;
    ctx.facts.push({
      id: "market-books",
      topic: "market",
      lean: "neutral",
      weight: 0.3,
      title: "Porównanie z innymi bukmacherami",
      text: `${best.marketBooks} innych bukmacherów daje temu typowi średnio ${pctStr(best.marketProb)} szans (po odjęciu marży); kurs ${best.bestPrice.toFixed(2).replace(".", ",")} to ${evStr(v)} względem ich uczciwego kursu.`,
      values: [String(best.marketBooks), pctStr(best.marketProb), evStr(v)],
      source: "odds",
    });
    detail.facts = ctx.facts;
  }
  // A neutral fact (e.g. "line-ups confirmed") is context, not an argument for a side.
  const supporting = ctx.facts.filter((f) => f.lean === lean && lean !== "neutral" && f.weight >= 0.12);
  const against = ctx.facts.filter((f) => (f.lean === opposite(lean) && lean !== "neutral") || (f.lean === "neutral" && f.severity));
  detail.supporting = supporting.map((f) => f.id);
  detail.risks = against.map((f) => f.id);

  const codes: RejectionCode[] = [];
  for (const f of against) if (f.severity === "red" && f.code) codes.push(f.code);

  const disagreement = logit(best.modelWin!) - logit(best.marketProb ?? best.modelWin!);
  if (disagreement > 1.1) {
    codes.push("MARKET_DISAGREEMENT");
    detail.reasons.push(
      `Model (${pctStr(best.modelWin!)}) jest znacznie bardziej przekonany niż rynek (${pctStr(best.marketProb!)}) — prawdopodobnie rynek uwzględnia informację, której nie ma w danych.`,
    );
  }
  const edge = best.edge!;
  if (edge < settings.minEv - 0.05 || disagreement < -0.9) {
    codes.push("NEGATIVE_VALUE");
    detail.reasons.push(`Ocena ${evStr(edge)} względem uczciwego kursu — model widzi ten typ wyraźnie słabiej niż rynek, więc kurs jest zbyt niski.`);
  }

  const base = {
    dataQuality,
    pick: { market: best.market, selection: best.selection, line: best.line, bookmaker: best.bestBookmaker, price: best.bestPrice },
    modelProb: best.modelWin,
    marketProb: best.marketProb,
    blendedProb: best.blended,
    ev: best.ev,
    detail,
  };

  if (codes.length) {
    for (const f of against.filter((x) => x.severity === "red")) detail.reasons.push(`${f.title}: ${f.text}`);
    return { ...base, stage: "risk", confidence: "REJECTED", rejectionCodes: [...new Set(codes)] };
  }

  // ───────────── Stage 3: quality grading ─────────────
  // Missing information already lowers data quality; only evidence against counts as a warning.
  const ambers = against.filter((f) => f.severity === "amber" && !f.unknown).length;
  const supportWeight = supporting.reduce((a, f) => a + f.weight, 0);
  const agrees = agreesWith(best);
  let confidence: Confidence;
  if (
    dataQuality >= settings.minDataQuality &&
    edge >= settings.minEv &&
    agrees &&
    confirmed(best) &&
    ambers <= 1 &&
    supporting.length >= 3 &&
    supportWeight >= 1
  ) {
    confidence = "HIGH";
  } else if (dataQuality >= 0.6 && edge >= settings.minEv - 0.04 && ambers <= 3 && supporting.length >= 2) {
    confidence = "MODERATE";
  } else {
    confidence = "LOW";
  }
  if (confidence !== "HIGH") {
    if (dataQuality < settings.minDataQuality) detail.reasons.push(`Jakość danych ${Math.round(dataQuality * 100)}% (próg ${Math.round(settings.minDataQuality * 100)}%).`);
    if (edge < settings.minEv) detail.reasons.push(`Przewaga nad uczciwym kursem ${evStr(edge)} poniżej progu ${evStr(settings.minEv)} (marża bukmachera ${pctStr(best.margin ?? 0)}).`);
    if (!best.marketBooks) detail.reasons.push(`Mniej niż ${MIN_MARKET_BOOKS} innych bukmacherów wycenia ten typ — kursu nie da się potwierdzić.`);
    else if (!confirmed(best)) {
      const v = best.bestPrice * best.marketProb! - 1;
      detail.reasons.push(
        v > 0
          ? `Kurs jest o ${pctStr(v)} wyższy od uczciwego kursu innych bukmacherów — tak duża różnica zwykle oznacza nieaktualny kurs, nie okazję.`
          : `Kurs jest o ${pctStr(-v)} niższy od uczciwego kursu innych bukmacherów.`,
      );
    }
    if (!agrees) detail.reasons.push("Model ocenia typ słabiej niż rynek.");
    if (ambers > 1) detail.reasons.push(`${ambers} sygnały ostrzegawcze.`);
    if (supporting.length < 3) detail.reasons.push(`Tylko ${supporting.length} mocne argumenty statystyczne za typem.`);
  }
  // "selected" is set by the pipeline only for picks that actually land on a published coupon.
  return { ...base, stage: "quality", confidence, rejectionCodes: [] };
}

const RESULT_TOTAL_KEYS: Array<[string, string]> = [
  ["goals_for", "goals_against"],
  ["points_for", "points_against"],
  ["runs_for", "runs_against"],
];

/**
 * Facts for an over/under line from the teams' own scoring history: how often
 * their recent matches and the head-to-heads went over this line, and what
 * their season averages add up to. Skipped when the line is not on the scale
 * of the recorded scores (e.g. a points line where results are kept in sets).
 */
export function totalLineFacts(d: EventDossier, line: number, names: { home: string; away: string }): Fact[] {
  const out: Fact[] = [];
  const pl = (x: number, dp = 1) => x.toFixed(dp).replace(".", ",");
  const all = [...d.home.recent, ...d.away.recent].map((r) => r.scored + r.conceded);
  if (all.length < 4) return out;
  const mean = all.reduce((a, b) => a + b, 0) / all.length;
  if (mean < line * 0.5 || mean > line * 1.7) return out;

  const shareFact = (id: string, label: string, totals: number[], source: string) => {
    if (totals.length < 4) return;
    const over = totals.filter((t) => t > line).length;
    const share = over / totals.length;
    if (Math.abs(share - 0.5) < 0.1) return;
    out.push({
      id,
      topic: source === "h2h" ? "h2h" : "form",
      lean: share > 0.5 ? "over" : "under",
      weight: clamp(0.1 + (Math.abs(share - 0.5) - 0.1) * 1.4, 0.12, 0.55),
      title: `${label}: ${share > 0.5 ? "powyżej" : "poniżej"} ${pl(line)}`,
      text: `${label}: ${share > 0.5 ? over : totals.length - over} z ${totals.length} meczów ${share > 0.5 ? "powyżej" : "poniżej"} linii ${pl(line)} (średnio ${pl(totals.reduce((a, b) => a + b, 0) / totals.length)}).`,
      values: [String(share > 0.5 ? over : totals.length - over), String(totals.length), pl(line)],
      source,
    });
  };
  shareFact("tot-home", `Ostatnie mecze ${names.home}`, d.home.recent.map((r) => r.scored + r.conceded), "form");
  shareFact("tot-away", `Ostatnie mecze ${names.away}`, d.away.recent.map((r) => r.scored + r.conceded), "form");
  if (d.h2h) shareFact("tot-h2h", "Bezpośrednie mecze", d.h2h.map((m) => m.homeScore + m.awayScore), "h2h");

  for (const [f, a] of RESULT_TOTAL_KEYS) {
    const hf = d.home.metrics[f], ha = d.home.metrics[a], af = d.away.metrics[f], aa = d.away.metrics[a];
    if (hf == null || ha == null || af == null || aa == null) continue;
    const exp = (hf + aa) / 2 + (af + ha) / 2;
    const rel = (exp - line) / line;
    if (Math.abs(rel) < 0.06) break;
    out.push({
      id: "tot-season",
      topic: "metrics",
      lean: rel > 0 ? "over" : "under",
      weight: clamp(Math.abs(rel) * 2, 0.15, 0.5),
      title: "Średnie sezonu",
      text: `Średnie sezonu (zdobyte i stracone obu drużyn) dają ok. ${pl(exp)} przy linii ${pl(line)}.`,
      values: [pl(exp), pl(line)],
      source: "standings",
    });
    break;
  }
  return out;
}

const pctStr = (p: number) => `${(p * 100).toFixed(1).replace(".", ",")}%`;
const evStr = (e: number) => `${e >= 0 ? "+" : ""}${(e * 100).toFixed(1).replace(".", ",")}%`;
