import { z } from "zod";
import { BOOKMAKERS, SPORTS } from "./domain";

/**
 * User-tunable engine settings. Defaults encode the product brief:
 * legs 1.20–1.30, coupon 3.00–4.00, quality over quantity.
 */
export const SettingsSchema = z
  .object({
    legOddsMin: z.number().min(1.01).max(3),
    legOddsMax: z.number().min(1.01).max(3),
    couponOddsMin: z.number().min(1.1).max(50),
    couponOddsMax: z.number().min(1.1).max(50),
    maxCoupons: z.number().int().min(1).max(10),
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
  })
  .refine((s) => s.legOddsMin < s.legOddsMax, { message: "Minimalny kurs zdarzenia musi być niższy od maksymalnego", path: ["legOddsMax"] })
  .refine((s) => s.couponOddsMin < s.couponOddsMax, { message: "Minimalny kurs kuponu musi być niższy od maksymalnego", path: ["couponOddsMax"] })
  .refine((s) => Math.pow(s.legOddsMax, s.maxLegs) >= s.couponOddsMin, {
    message: "Przy tych kursach i liczbie zdarzeń nie da się osiągnąć minimalnego kursu kuponu",
    path: ["maxLegs"],
  });

export type Settings = z.infer<typeof SettingsSchema>;

export const DEFAULT_SETTINGS: Settings = {
  legOddsMin: 1.2,
  legOddsMax: 1.3,
  couponOddsMin: 3,
  couponOddsMax: 4,
  maxCoupons: 5,
  maxLegs: 7,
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
};
