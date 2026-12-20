import { z } from "zod";
import { BOOKMAKERS, SPORTS } from "./domain";

/**
 * User-tunable engine settings. Defaults encode the product brief:
 * four legs at 1.50–2.20, coupon at least 8.00, quality over quantity.
 * A second, independent profile ("short" coupons) builds 2–3 legs at higher
 * prices to a total around 3.50 — the same HIGH-only bar, its own daily cap.
 */
export const SettingsSchema = z
  .object({
    legOddsMin: z.number().min(1.01).max(3),
    legOddsMax: z.number().min(1.01).max(3),
    couponOddsMin: z.number().min(1.1).max(50),
    couponOddsMax: z.number().min(1.1).max(50),
    maxCoupons: z.number().int().min(1).max(10),
    minLegs: z.number().int().min(2).max(10),
    maxLegs: z.number().int().min(2).max(10),
    minDataQuality: z.number().min(0.4).max(1),
    maxOddsAgeMinutes: z.number().int().min(2).max(240),
    minMinutesToStart: z.number().int().min(5).max(600),
    /**
     * Floor for the edge over the fair (margin-free) price, per unit. The
     * bookmaker's margin is not held against a pick; -0.03 tolerates the model
     * being 3% less sure than the fair market.
     */
    minEv: z.number().min(-0.2).max(0.2),
    maxPerCompetition: z.number().int().min(1).max(5),
    maxPerSport: z.number().int().min(1).max(10),
    enabledSports: z.array(z.enum(SPORTS)).min(1),
    enabledBookmakers: z.array(z.enum(BOOKMAKERS)).min(1),
    analysisTime: z.string().regex(/^\d{2}:\d{2}$/),
    recheckMinutesBefore: z.number().int().min(15).max(360),
    narrative: z.enum(["auto", "template"]),
    applyStakeTax: z.boolean(),
    bankrollUnits: z.number().min(1).max(100000),
    stakeUnits: z.number().min(0.1).max(1000),
    monthlyBudgetPln: z.number().min(0).max(1_000_000),
    shortEnabled: z.boolean(),
    shortLegOddsMin: z.number().min(1.01).max(5),
    shortLegOddsMax: z.number().min(1.01).max(5),
    shortCouponOddsMin: z.number().min(1.1).max(50),
    shortCouponOddsMax: z.number().min(1.1).max(50),
    shortMaxLegs: z.number().int().min(2).max(4),
    shortMaxCoupons: z.number().int().min(0).max(10),
  })
  .refine((s) => s.legOddsMin < s.legOddsMax, { message: "Minimalny kurs zdarzenia musi być niższy od maksymalnego", path: ["legOddsMax"] })
  .refine((s) => s.couponOddsMin < s.couponOddsMax, { message: "Minimalny kurs kuponu musi być niższy od maksymalnego", path: ["couponOddsMax"] })
  .refine((s) => Math.pow(s.legOddsMax, s.maxLegs) >= s.couponOddsMin, {
    message: "Przy tych kursach i liczbie zdarzeń nie da się osiągnąć minimalnego kursu kuponu",
    path: ["maxLegs"],
  })
  .refine((s) => s.minLegs <= s.maxLegs, { message: "Minimalna liczba zdarzeń nie może być wyższa od maksymalnej", path: ["minLegs"] })
  .refine((s) => Math.pow(s.legOddsMin, s.minLegs) <= s.couponOddsMax, {
    message: "Przy tych kursach i liczbie zdarzeń każdy kupon przekroczy maksymalny kurs",
    path: ["minLegs"],
  })
  .refine((s) => s.shortLegOddsMin < s.shortLegOddsMax, { message: "Minimalny kurs zdarzenia krótkiego kuponu musi być niższy od maksymalnego", path: ["shortLegOddsMax"] })
  .refine((s) => s.shortCouponOddsMin < s.shortCouponOddsMax, { message: "Minimalny kurs krótkiego kuponu musi być niższy od maksymalnego", path: ["shortCouponOddsMax"] })
  .refine((s) => Math.pow(s.shortLegOddsMax, s.shortMaxLegs) >= s.shortCouponOddsMin, {
    message: "Przy tych kursach i liczbie zdarzeń krótki kupon nie osiągnie minimalnego kursu",
    path: ["shortMaxLegs"],
  });

export type Settings = z.infer<typeof SettingsSchema>;

export const DEFAULT_SETTINGS: Settings = {
  legOddsMin: 1.5,
  legOddsMax: 2.2,
  couponOddsMin: 8,
  couponOddsMax: 10,
  maxCoupons: 4,
  minLegs: 4,
  maxLegs: 4,
  minDataQuality: 0.72,
  maxOddsAgeMinutes: 30,
  minMinutesToStart: 30,
  minEv: -0.03,
  maxPerCompetition: 2,
  maxPerSport: 3,
  enabledSports: [...SPORTS],
  enabledBookmakers: [...BOOKMAKERS],
  analysisTime: "08:00",
  recheckMinutesBefore: 90,
  narrative: "auto",
  applyStakeTax: true,
  bankrollUnits: 100,
  stakeUnits: 1,
  monthlyBudgetPln: 200,
  shortEnabled: true,
  shortLegOddsMin: 1.4,
  shortLegOddsMax: 2,
  shortCouponOddsMin: 3.4,
  shortCouponOddsMax: 3.7,
  shortMaxLegs: 3,
  shortMaxCoupons: 2,
};

/**
 * The settings the generic builder and validator see for short coupons: the
 * short price windows and leg cap in place of the standard ones. Everything
 * else (HIGH only, freshness, correlation caps) is shared.
 */
export function shortProfile(s: Settings): Settings {
  return {
    ...s,
    legOddsMin: s.shortLegOddsMin,
    legOddsMax: s.shortLegOddsMax,
    couponOddsMin: s.shortCouponOddsMin,
    couponOddsMax: s.shortCouponOddsMax,
    minLegs: 2,
    maxLegs: s.shortMaxLegs,
    maxCoupons: s.shortMaxCoupons,
  };
}

export type CouponKind = "standard" | "short";
export const COUPON_KIND_LABEL: Record<CouponKind, string> = { standard: "AKO", short: "Krótki" };
