import type { Bookmaker, Confidence, Market, Selection, Sport } from "@/lib/domain";
import type { Settings } from "@/lib/settings-schema";
import type { Offer } from "./selection";

/**
 * AKO builder. Works on already-qualified picks only — it never lowers the
 * bar to reach a target price. Coupons are built one at a time; every event a
 * coupon uses is removed from the pool (global, per-day lock).
 */

export interface LegCandidate {
  analysisId: number;
  eventId: string;
  sport: Sport;
  competitionId: string;
  homeId: string;
  awayId: string;
  label: string;
  startTime: string;
  market: Market;
  selection: Selection;
  line: number | null;
  blendedProb: number;
  modelProb: number;
  ev: number;
  confidence: Confidence;
  offers: Offer[];
}

export interface BuiltLeg extends LegCandidate {
  price: number;
  bookmaker: Bookmaker;
}

export interface BuiltCoupon {
  bookmaker: Bookmaker;
  legs: BuiltLeg[];
  totalOdds: number;
  combinedProb: number;
}

export interface CheckResult {
  key: string;
  label: string;
  ok: boolean;
  detail: string;
}

const SEARCH_WIDTH = 24;

export function minLegsFor(s: Settings) {
  return Math.max(2, s.minLegs, Math.ceil(Math.log(s.couponOddsMin) / Math.log(s.legOddsMax) - 1e-9));
}

export function buildCoupons(
  pool: LegCandidate[],
  lockedEventIds: Set<string>,
  settings: Settings,
  maxNew: number,
  asOf: Date,
): { coupons: BuiltCoupon[]; notes: string[] } {
  const notes: string[] = [];
  const used = new Set(lockedEventIds);
  const coupons: BuiltCoupon[] = [];
  const minLegs = minLegsFor(settings);
  const eligible = pool.filter(
    (c) =>
      c.confidence === "HIGH" &&
      (new Date(c.startTime).getTime() - asOf.getTime()) / 60000 >= settings.minMinutesToStart,
  );
  if (eligible.length < minLegs) {
    notes.push(
      `Zakwalifikowano ${eligible.length} zdarzeń HIGH; kupon w przedziale ${fmt(settings.couponOddsMin)}–${fmt(settings.couponOddsMax)} wymaga co najmniej ${minLegs}.`,
    );
    return { coupons, notes };
  }

  for (let n = 0; n < maxNew; n++) {
    let best: BuiltCoupon | null = null;
    let bestScore = -Infinity;
    for (const bm of settings.enabledBookmakers) {
      const legs: BuiltLeg[] = eligible
        .filter((c) => !used.has(c.eventId))
        .flatMap((c) => {
          const o = c.offers.find(
            (x) =>
              x.bookmaker === bm &&
              x.price >= settings.legOddsMin - 1e-9 &&
              x.price <= settings.legOddsMax + 1e-9 &&
              x.ageMin <= settings.maxOddsAgeMinutes,
          );
          return o ? [{ ...c, price: o.price, bookmaker: bm }] : [];
        })
        // Best value first: in a wide price window the most probable legs are just the
        // cheapest ones, and cheap legs alone never reach the coupon's total.
        .sort((a, b) => b.ev - a.ev || b.blendedProb - a.blendedProb);
      const window = searchWindow(legs, settings);
      if (window.length < minLegs) continue;
      const found = search(window, settings, minLegs);
      if (found && found.score > bestScore) {
        bestScore = found.score;
        best = found.coupon;
      }
    }
    if (!best) {
      if (n === 0) notes.push("Nie da się zestawić kuponu w przedziale kursowym z dostępnych zdarzeń HIGH u jednego bukmachera.");
      else notes.push(`Po ${n} kuponie(-ach) pozostałe zdarzenia nie tworzą kolejnego kuponu spełniającego wymagania.`);
      break;
    }
    coupons.push(best);
    for (const l of best.legs) used.add(l.eventId);
  }
  return { coupons, notes };
}

/**
 * The legs the search looks at: the best-valued ones, but no sport takes more
 * than half the window — otherwise one dominant sport fills it and the per-sport
 * cap leaves nothing to combine with.
 */
function searchWindow(sorted: BuiltLeg[], s: Settings): BuiltLeg[] {
  const perSport = Math.max(s.maxPerSport, Math.ceil(SEARCH_WIDTH / 2));
  const count = new Map<string, number>();
  const out: BuiltLeg[] = [];
  for (const l of sorted) {
    const n = count.get(l.sport) ?? 0;
    if (n >= perSport) continue;
    count.set(l.sport, n + 1);
    out.push(l);
    if (out.length >= SEARCH_WIDTH) break;
  }
  return out;
}

/** Depth-first search maximising combined probability (plus a small diversity bonus). */
function search(legs: BuiltLeg[], s: Settings, minLegs: number): { coupon: BuiltCoupon; score: number } | null {
  let bestScore = -Infinity;
  let bestSet: BuiltLeg[] | null = null;
  const chosen: BuiltLeg[] = [];

  const scoreOf = (set: BuiltLeg[]) => {
    const logP = set.reduce((a, l) => a + Math.log(l.blendedProb), 0);
    const sports = new Set(set.map((l) => l.sport)).size;
    const comps = new Set(set.map((l) => l.competitionId)).size;
    return logP + 0.012 * sports + 0.006 * comps;
  };

  const rec = (start: number, product: number, logP: number) => {
    const k = chosen.length;
    if (k >= minLegs && product >= s.couponOddsMin - 1e-9 && product <= s.couponOddsMax + 1e-9) {
      const sc = scoreOf(chosen);
      if (sc > bestScore) {
        bestScore = sc;
        bestSet = [...chosen];
      }
    }
    if (k >= s.maxLegs) return;
    // Adding legs only lowers log-probability; diversity bonus is bounded.
    if (logP + 0.012 * 11 + 0.006 * 11 <= bestScore) return;
    for (let i = start; i < legs.length; i++) {
      const l = legs[i];
      const p = product * l.price;
      if (p > s.couponOddsMax + 1e-9) continue;
      if (p * Math.pow(s.legOddsMax, s.maxLegs - k - 1) < s.couponOddsMin - 1e-9) continue;
      if (!compatible(chosen, l, s)) continue;
      chosen.push(l);
      rec(i + 1, p, logP + Math.log(l.blendedProb));
      chosen.pop();
    }
  };
  rec(0, 1, 0);
  if (!bestSet) return null;
  const set = bestSet as BuiltLeg[];
  const ordered = [...set].sort((a, b) => a.startTime.localeCompare(b.startTime));
  return {
    score: bestScore,
    coupon: {
      bookmaker: set[0].bookmaker,
      legs: ordered,
      totalOdds: roundOdds(set.reduce((a, l) => a * l.price, 1)),
      combinedProb: set.reduce((a, l) => a * l.blendedProb, 1),
    },
  };
}

/** Correlation guard: one leg per event, no shared participant, competition/sport caps. */
function compatible(chosen: BuiltLeg[], l: BuiltLeg, s: Settings) {
  let comp = 0;
  let sport = 0;
  for (const c of chosen) {
    if (c.eventId === l.eventId) return false;
    if (c.homeId === l.homeId || c.homeId === l.awayId || c.awayId === l.homeId || c.awayId === l.awayId) return false;
    if (c.competitionId === l.competitionId) comp++;
    if (c.sport === l.sport) sport++;
  }
  return comp < s.maxPerCompetition && sport < s.maxPerSport;
}

export function roundOdds(x: number) {
  return Math.round(x * 100) / 100;
}

const fmt = (x: number) => x.toFixed(2).replace(".", ",");

/**
 * Pre-publication validation. A coupon that fails any check is not published.
 */
export function validateCoupon(
  c: BuiltCoupon,
  others: BuiltCoupon[],
  lockedEventIds: Set<string>,
  s: Settings,
  slateDate: string,
  slateDateOf: (iso: string) => string,
  asOf: Date,
): CheckResult[] {
  const checks: CheckResult[] = [];
  const ids = c.legs.map((l) => l.eventId);
  const dupInside = ids.length !== new Set(ids).size;
  const elsewhere = ids.filter((id) => lockedEventIds.has(id) || others.some((o) => o !== c && o.legs.some((l) => l.eventId === id)));
  checks.push({
    key: "duplicates",
    label: "Duplikaty wydarzeń",
    ok: !dupInside && elsewhere.length === 0,
    detail: dupInside ? "Zdarzenie powtórzone w kuponie" : elsewhere.length ? `Zdarzenie użyte na innym kuponie: ${elsewhere.join(", ")}` : `${ids.length} unikalnych wydarzeń, żadne nie występuje na innym kuponie dnia`,
  });
  const marketKeys = c.legs.map((l) => `${l.eventId}|${l.market}`);
  checks.push({
    key: "markets",
    label: "Duplikaty rynków",
    ok: marketKeys.length === new Set(marketKeys).size,
    detail: "Jeden rynek na wydarzenie",
  });
  const product = roundOdds(c.legs.reduce((a, l) => a * l.price, 1));
  const legsOk = c.legs.every((l) => l.price >= s.legOddsMin - 1e-9 && l.price <= s.legOddsMax + 1e-9);
  checks.push({
    key: "odds",
    label: "Kursy",
    ok: legsOk && product === c.totalOdds && product >= s.couponOddsMin - 1e-9 && product <= s.couponOddsMax + 1e-9,
    detail: `Zdarzenia ${fmt(Math.min(...c.legs.map((l) => l.price)))}–${fmt(Math.max(...c.legs.map((l) => l.price)))}; iloczyn ${fmt(product)} w przedziale ${fmt(s.couponOddsMin)}–${fmt(s.couponOddsMax)}`,
  });
  const avail = c.legs.every((l) => l.offers.some((o) => o.bookmaker === c.bookmaker && o.price === l.price && o.ageMin <= s.maxOddsAgeMinutes));
  checks.push({
    key: "availability",
    label: "Dostępność typów",
    ok: avail,
    detail: `Wszystkie typy dostępne u jednego bukmachera; najstarszy kurs ${Math.max(...c.legs.map((l) => l.offers.find((o) => o.bookmaker === c.bookmaker)?.ageMin ?? 999))} min`,
  });
  const teamIds = c.legs.flatMap((l) => [l.homeId, l.awayId]);
  const comps = new Map<string, number>();
  for (const l of c.legs) comps.set(l.competitionId, (comps.get(l.competitionId) ?? 0) + 1);
  const corrOk = teamIds.length === new Set(teamIds).size && [...comps.values()].every((v) => v <= s.maxPerCompetition);
  checks.push({
    key: "correlation",
    label: "Korelacja zdarzeń",
    ok: corrOk,
    detail: `Brak wspólnych uczestników; maks. ${Math.max(...comps.values())} z jednych rozgrywek; ${new Set(c.legs.map((l) => l.sport)).size} dyscyplin`,
  });
  const timesOk = c.legs.every(
    (l) => slateDateOf(l.startTime) === slateDate && (new Date(l.startTime).getTime() - asOf.getTime()) / 60000 >= s.minMinutesToStart,
  );
  checks.push({
    key: "times",
    label: "Daty i godziny",
    ok: timesOk,
    detail: `Wszystkie wydarzenia w dniu ${slateDate}, start za co najmniej ${s.minMinutesToStart} min`,
  });
  checks.push({
    key: "quality",
    label: "Jakość selekcji",
    ok: c.legs.every((l) => l.confidence === "HIGH"),
    detail: "Wyłącznie zdarzenia HIGH CONFIDENCE",
  });
  return checks;
}
