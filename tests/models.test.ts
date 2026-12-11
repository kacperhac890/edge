import { describe, expect, it } from "vitest";
import { SPORTS, type Market, type Selection } from "@/lib/domain";
import { runModel } from "@/server/engine/models";
import { demoCalendar, demoStats } from "@/server/providers/demo";

// Every sport's model, fed with realistic (synthetic) dossiers: probabilities
// must be proper and complementary selections must add up.
describe("sport models on demo dossiers", async () => {
  const date = "2026-12-11";
  const asOf = new Date("2026-12-11T06:00:00Z");
  const events = await demoCalendar.fetchEvents(date, [...SPORTS], asOf);

  it("the demo slate covers every sport", () => {
    expect(new Set(events.map((e) => e.sport)).size).toBe(SPORTS.length);
  });

  for (const sport of SPORTS) {
    it(`${sport}: outcomes are valid probabilities`, async () => {
      const sample = events.filter((e) => e.sport === sport).slice(0, 4);
      let priced = 0;
      for (const e of sample) {
        const d = await demoStats.fetchDossier({ ...e, id: `demo:${e.sport}:${e.sourceEventId}` }, asOf);
        if (!d) continue;
        const m = runModel(d);
        if (!m) continue;
        expect(m.coverage).toBeGreaterThan(0);
        expect(m.coverage).toBeLessThanOrEqual(1);
        const pairs: Array<[Market, Selection, Selection, number | null]> = [
          ["match_winner", "home", "away", null],
          ["draw_no_bet", "home", "away", null],
        ];
        for (const [mk, a, b, line] of pairs) {
          const pa = m.price(mk, a, line);
          const pb = m.price(mk, b, line);
          if (!pa || !pb) continue;
          priced++;
          for (const p of [pa, pb]) {
            expect(p.win).toBeGreaterThanOrEqual(0);
            expect(p.win + p.push).toBeLessThanOrEqual(1 + 1e-9);
          }
          if (mk === "draw_no_bet") expect(pa.win + pb.win + pa.push).toBeCloseTo(1, 6);
          else {
            const draw = m.price("match_winner", "draw", null)?.win ?? 0;
            expect(pa.win + pb.win + draw).toBeCloseTo(1, 4);
          }
        }
      }
      expect(priced).toBeGreaterThan(0);
    });
  }
});
