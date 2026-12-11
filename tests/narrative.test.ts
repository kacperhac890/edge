import { describe, expect, it } from "vitest";
import { guardNarrative, MISSING_INJURIES, type FactSheet, type Narrative } from "@/server/engine/narrative";

const fs: FactSheet = {
  event: { sport: "football", home: "Rudwick Rovers", away: "Halford", competition: "Premier", start: "2026-12-11T19:45:00Z" },
  pick: { label: "Rudwick Rovers lub remis", market: "Podwójna szansa", price: "1,24", bookmaker: "STS" },
  model: { method: "Poisson", modelProb: "84,1%", marketProb: "79,8%", blendedProb: "81,6%", ev: "+1,2%" },
  facts: [
    { id: "f1", topic: "form", supports: "pick", text: "Rudwick: 4 zwycięstwa w ostatnich 5 meczach", values: ["4", "5"] },
    { id: "f2", topic: "metrics", supports: "pick", text: "xG różnica +0,62 na mecz", values: ["0,62"] },
    { id: "f3", topic: "absences", supports: "context", text: `${MISSING_INJURIES} (Halford)`, values: [] },
  ],
  alternatives: [{ id: "a1", label: "Rudwick Rovers wygra", price: "1,62", blended: "60,2%", ev: "-2,4%", inRange: false }],
  missing: [],
};

const good: Narrative = {
  summary: "Rudwick Rovers lub remis @ 1,24: 4 zwycięstwa w 5 meczach i przewaga xG.",
  why: [{ text: "Gospodarze wygrali 4 z 5 ostatnich meczów.", facts: ["f1"] }],
  form: { text: "Różnica xG +0,62 na mecz.", facts: ["f2"] },
  absences: { text: `${MISSING_INJURIES} dla gości.`, facts: ["f3"] },
  lossScenario: [{ text: "Wczesna bramka gości zmienia przebieg meczu.", facts: ["f2"] }],
  marketChoice: { text: "Zwycięstwo gospodarzy płaci 1,62, ale poza przedziałem.", facts: ["a1"] },
};

describe("narrative guard — AI may only restate computed facts", () => {
  it("accepts a narrative that cites its facts", () => {
    expect(guardNarrative(good, fs)).toEqual({ ok: true });
  });

  it("rejects an invented number", () => {
    const bad = { ...good, why: [{ text: "Gospodarze wygrali 9 z 10 meczów.", facts: ["f1"] }] };
    expect(guardNarrative(bad, fs).ok).toBe(false);
  });

  it("rejects a number cited from the wrong fact", () => {
    const bad = { ...good, form: { text: "Różnica xG +0,62 na mecz.", facts: ["f1"] } };
    expect(guardNarrative(bad, fs).ok).toBe(false);
  });

  it("rejects unknown fact ids and unsourced arguments", () => {
    expect(guardNarrative({ ...good, why: [{ text: "Dobra forma.", facts: ["f99"] }] }, fs).ok).toBe(false);
    expect(guardNarrative({ ...good, why: [{ text: "Dobra forma.", facts: [] }] }, fs).ok).toBe(false);
  });

  it("must not hide missing injury information", () => {
    const bad = { ...good, absences: { text: "Obie drużyny w pełnym składzie.", facts: ["f3"] } };
    expect(guardNarrative(bad, fs)).toEqual({ ok: false, reason: "pominięto brak informacji o kontuzjach" });
  });
});
