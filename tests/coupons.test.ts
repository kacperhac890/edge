import { describe, expect, it } from "vitest";
import { SPORTS, type Bookmaker, type Sport } from "@/lib/domain";
import { DEFAULT_SETTINGS, SettingsSchema, shortProfile, type Settings } from "@/lib/settings-schema";
import { buildCoupons, minLegsFor, validateCoupon, type LegCandidate } from "@/server/engine/coupons";

/** Cheap legs, many of them: exercises the generic builder outside the default profile. */
const CHEAP: Settings = { ...DEFAULT_SETTINGS, legOddsMin: 1.2, legOddsMax: 1.3, couponOddsMin: 3, couponOddsMax: 4, minLegs: 2, maxLegs: 7 };

const asOf = new Date("2026-12-11T07:00:00Z");
const day = (iso: string) => iso.slice(0, 10);

function leg(i: number, o: Partial<LegCandidate> & { price?: number; book?: Bookmaker } = {}): LegCandidate {
  const sport: Sport = o.sport ?? SPORTS[i % SPORTS.length];
  const price = o.price ?? 1.2 + ((i * 7) % 11) / 100;
  return {
    analysisId: i,
    eventId: o.eventId ?? `ev-${i}`,
    sport,
    competitionId: o.competitionId ?? `comp-${i % 9}`,
    homeId: `t-${i}-h`,
    awayId: `t-${i}-a`,
    label: `Event ${i}`,
    startTime: o.startTime ?? new Date(asOf.getTime() + (2 + (i % 10)) * 3600_000).toISOString(),
    market: "match_winner",
    selection: "home",
    line: null,
    blendedProb: 1 / price - 0.01 + (i % 5) / 400,
    modelProb: 1 / price,
    ev: 0.01,
    confidence: o.confidence ?? "HIGH",
    offers: [{ bookmaker: o.book ?? "sts", price, lastUpdate: asOf.toISOString(), ageMin: 3 }],
    ...o,
  };
}

describe("buildCoupons", () => {
  const pool = Array.from({ length: 30 }, (_, i) => leg(i));
  const { coupons } = buildCoupons(pool, new Set(), CHEAP, 5, asOf);

  it("builds coupons whose total odds lie in 3.00–4.00 from 1.20–1.30 legs", () => {
    expect(coupons.length).toBeGreaterThan(0);
    for (const c of coupons) {
      expect(c.totalOdds).toBeGreaterThanOrEqual(3);
      expect(c.totalOdds).toBeLessThanOrEqual(4);
      expect(c.totalOdds).toBeCloseTo(c.legs.reduce((a, l) => a * l.price, 1), 2);
      for (const l of c.legs) {
        expect(l.price).toBeGreaterThanOrEqual(1.2);
        expect(l.price).toBeLessThanOrEqual(1.3);
        expect(l.bookmaker).toBe(c.bookmaker);
      }
    }
  });

  it("never repeats an event on the same day", () => {
    const ids = coupons.flatMap((c) => c.legs.map((l) => l.eventId));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("respects per-competition and per-sport caps", () => {
    for (const c of coupons) {
      const comps = new Map<string, number>();
      const sports = new Map<string, number>();
      for (const l of c.legs) {
        comps.set(l.competitionId, (comps.get(l.competitionId) ?? 0) + 1);
        sports.set(l.sport, (sports.get(l.sport) ?? 0) + 1);
      }
      expect(Math.max(...comps.values())).toBeLessThanOrEqual(CHEAP.maxPerCompetition);
      expect(Math.max(...sports.values())).toBeLessThanOrEqual(CHEAP.maxPerSport);
    }
  });

  it("passes every pre-publication check", () => {
    for (const c of coupons) {
      const checks = validateCoupon(c, coupons, new Set(), CHEAP, "2026-12-11", day, asOf);
      expect(checks.filter((x) => !x.ok)).toEqual([]);
    }
  });

  it("skips events already locked by earlier coupons of the day", () => {
    const locked = new Set(pool.slice(0, 20).map((p) => p.eventId));
    const r = buildCoupons(pool, locked, CHEAP, 5, asOf);
    for (const c of r.coupons) for (const l of c.legs) expect(locked.has(l.eventId)).toBe(false);
  });

  it("ignores non-HIGH picks and refuses to force a coupon", () => {
    const weak = Array.from({ length: 20 }, (_, i) => leg(i, { confidence: "MODERATE" }));
    const r = buildCoupons(weak, new Set(), CHEAP, 5, asOf);
    expect(r.coupons).toEqual([]);
    expect(r.notes[0]).toMatch(/wymaga co najmniej 5/);
  });

  it("four legs at the 1.30 cap cannot reach 3.00", () => {
    expect(minLegsFor(CHEAP)).toBe(5);
    const four = Array.from({ length: 4 }, (_, i) => leg(i, { price: 1.3 }));
    expect(buildCoupons(four, new Set(), CHEAP, 5, asOf).coupons).toEqual([]);
  });

  it("does not mix bookmakers inside one coupon", () => {
    const mixed = Array.from({ length: 10 }, (_, i) => leg(i, { book: i % 2 ? "sts" : "superbet" }));
    const r = buildCoupons(mixed, new Set(), CHEAP, 5, asOf);
    for (const c of r.coupons) expect(new Set(c.legs.map((l) => l.bookmaker)).size).toBe(1);
  });
});

describe("validateCoupon", () => {
  it("flags duplicates, stale odds, correlated legs and wrong dates", () => {
    const legs = Array.from({ length: 5 }, (_, i) => ({ ...leg(i, { price: 1.26 }), price: 1.26, bookmaker: "sts" as Bookmaker }));
    legs[1] = { ...legs[1], homeId: legs[0].homeId };
    legs[2] = { ...legs[2], offers: [{ bookmaker: "sts", price: 1.26, lastUpdate: asOf.toISOString(), ageMin: 120 }] };
    legs[3] = { ...legs[3], startTime: "2026-12-12T20:00:00Z" };
    const c = { bookmaker: "sts" as Bookmaker, legs, totalOdds: 3.18, combinedProb: 0.3 };
    const failed = validateCoupon(c, [], new Set([legs[4].eventId]), CHEAP, "2026-12-11", day, asOf)
      .filter((x) => !x.ok)
      .map((x) => x.key);
    expect(failed).toEqual(expect.arrayContaining(["duplicates", "availability", "correlation", "times"]));
  });
});

describe("settings schema", () => {
  it("rejects impossible odds windows", () => {
    expect(SettingsSchema.safeParse({ ...CHEAP, maxLegs: 4 }).success).toBe(false);
    expect(SettingsSchema.safeParse({ ...CHEAP, legOddsMin: 1.4 }).success).toBe(false);
    expect(SettingsSchema.safeParse(CHEAP).success).toBe(true);
    expect(SettingsSchema.safeParse(DEFAULT_SETTINGS).success).toBe(true);
    expect(SettingsSchema.safeParse({ ...DEFAULT_SETTINGS, minLegs: 5 }).success).toBe(false);
    expect(SettingsSchema.safeParse({ ...DEFAULT_SETTINGS, legOddsMin: 1.9 }).success).toBe(false);
  });
});

describe("buildCoupons with one dominant sport", () => {
  it("still combines the few legs of other sports into several coupons", () => {
    // 30 football legs that are all more probable than the 6 basketball legs:
    // a probability-only window would hold football only and the per-sport cap
    // (3) would allow no coupon at all.
    const football = Array.from({ length: 30 }, (_, i) => leg(i, { sport: "football", price: 1.21 + (i % 9) / 100, competitionId: `fb-${i % 15}`, blendedProb: 0.86 }));
    const basket = Array.from({ length: 6 }, (_, i) => leg(100 + i, { sport: "basketball", price: 1.25, competitionId: `bb-${i}`, blendedProb: 0.78 }));
    const { coupons } = buildCoupons([...football, ...basket], new Set(), CHEAP, 5, asOf);
    expect(coupons.length).toBeGreaterThanOrEqual(2);
    for (const c of coupons) {
      const bySport = new Map<string, number>();
      for (const l of c.legs) bySport.set(l.sport, (bySport.get(l.sport) ?? 0) + 1);
      expect(Math.max(...bySport.values())).toBeLessThanOrEqual(CHEAP.maxPerSport);
    }
  });
});

describe("short coupons (2–3 legs at higher prices)", () => {
  const short = shortProfile(DEFAULT_SETTINGS);
  const prices = [1.42, 1.5, 1.55, 1.62, 1.7, 1.78, 1.85, 1.9, 1.95, 2.0, 2.2, 1.25];
  const pool = Array.from({ length: 24 }, (_, i) => leg(i, { price: prices[i % prices.length] }));
  const { coupons } = buildCoupons(pool, new Set(), short, 2, asOf);

  it("builds 2–3 legs priced 1.40–2.00 to a total of 3.40–3.70", () => {
    expect(coupons.length).toBe(2);
    for (const c of coupons) {
      expect(c.legs.length).toBeGreaterThanOrEqual(2);
      expect(c.legs.length).toBeLessThanOrEqual(3);
      expect(c.totalOdds).toBeGreaterThanOrEqual(3.4);
      expect(c.totalOdds).toBeLessThanOrEqual(3.7);
      for (const l of c.legs) {
        expect(l.price).toBeGreaterThanOrEqual(1.4);
        expect(l.price).toBeLessThanOrEqual(2);
      }
    }
  });

  it("passes the same pre-publication checks against the short profile", () => {
    for (const c of coupons) {
      const checks = validateCoupon(c, coupons, new Set(), short, day(c.legs[0].startTime), day, asOf);
      expect(checks.filter((k) => !k.ok)).toEqual([]);
    }
  });

  it("takes only HIGH picks and never an event already on a coupon", () => {
    const mixed = pool.map((l, i) => (i % 2 ? { ...l, confidence: "MODERATE" as const } : l));
    const locked = new Set(["ev-0", "ev-2"]);
    const r = buildCoupons(mixed, locked, short, 3, asOf);
    for (const c of r.coupons) {
      for (const l of c.legs) {
        expect(l.confidence).toBe("HIGH");
        expect(locked.has(l.eventId)).toBe(false);
      }
    }
  });
});

describe("AKO: four legs, total at least 8.00", () => {
  const prices = [1.5, 1.52, 1.55, 1.6, 1.68, 1.75, 1.82, 1.9, 2.0, 2.1, 2.2, 1.35, 2.6];
  const pool = Array.from({ length: 39 }, (_, i) => leg(i, { price: prices[i % prices.length], ev: -0.02 + (i % 6) / 100 }));
  const { coupons } = buildCoupons(pool, new Set(), DEFAULT_SETTINGS, 4, asOf);

  it("always has exactly four legs priced 1.50–2.20 and a total of 8.00–10.00", () => {
    expect(coupons.length).toBe(4);
    for (const c of coupons) {
      expect(c.legs).toHaveLength(4);
      expect(c.totalOdds).toBeGreaterThanOrEqual(8);
      expect(c.totalOdds).toBeLessThanOrEqual(10);
      for (const l of c.legs) {
        expect(l.price).toBeGreaterThanOrEqual(1.5);
        expect(l.price).toBeLessThanOrEqual(2.2);
      }
      expect(validateCoupon(c, coupons, new Set(), DEFAULT_SETTINGS, day(c.legs[0].startTime), day, asOf).filter((k) => !k.ok)).toEqual([]);
    }
  });

  it("finds a coupon when many cheap legs are more probable than the ones it needs", () => {
    const cheap = Array.from({ length: 40 }, (_, i) => leg(i, { price: 1.5, ev: -0.03, blendedProb: 0.65 }));
    const dear = Array.from({ length: 6 }, (_, i) => leg(100 + i, { price: 1.9, ev: 0.01, blendedProb: 0.53, competitionId: `d-${i}`, sport: SPORTS[i] }));
    expect(buildCoupons([...cheap, ...dear], new Set(), DEFAULT_SETTINGS, 1, asOf).coupons).toHaveLength(1);
  });

  it("refuses with three qualified events", () => {
    const r = buildCoupons(pool.slice(5, 8), new Set(), DEFAULT_SETTINGS, 4, asOf);
    expect(r.coupons).toEqual([]);
    expect(r.notes[0]).toMatch(/wymaga co najmniej 4/);
  });
});
