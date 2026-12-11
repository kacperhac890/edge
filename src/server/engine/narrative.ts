import { z } from "zod";
import { describePick, MARKET_LABEL, type Market, type Selection, type Sport } from "@/lib/domain";
import type { Fact } from "./context";
import type { AnalysisResult, Candidate } from "./selection";

/**
 * WHY THIS PICK? — the interpretation layer.
 *
 * Honesty mechanism: the narrative may only restate facts the engine computed
 * from fetched data. Every sentence cites fact ids; every number it contains
 * must appear in a cited fact. A narrative that fails the guard is discarded
 * and the deterministic template (built from the same facts) is used instead.
 */

export const NarrativeSchema = z.object({
  summary: z.string(),
  why: z.array(z.object({ text: z.string(), facts: z.array(z.string()) })),
  form: z.object({ text: z.string(), facts: z.array(z.string()) }),
  absences: z.object({ text: z.string(), facts: z.array(z.string()) }),
  lossScenario: z.array(z.object({ text: z.string(), facts: z.array(z.string()) })),
  marketChoice: z.object({ text: z.string(), facts: z.array(z.string()) }),
});
export type Narrative = z.infer<typeof NarrativeSchema>;

export const MISSING_INJURIES = "Brak potwierdzonych informacji o kontuzjach";

export interface FactSheet {
  event: { sport: Sport; home: string; away: string; competition: string; start: string };
  pick: { label: string; market: string; price: string; bookmaker: string };
  model: { method: string | null; modelProb: string; marketProb: string; blendedProb: string; ev: string };
  facts: Array<{ id: string; topic: string; supports: "pick" | "against" | "context"; text: string; values: string[] }>;
  alternatives: Array<{ id: string; label: string; price: string; blended: string; ev: string; inRange: boolean }>;
  missing: string[];
}

const pct = (p: number | null) => (p == null ? "—" : `${(p * 100).toFixed(1).replace(".", ",")}%`);
const evs = (e: number | null) => (e == null ? "—" : `${e >= 0 ? "+" : ""}${(e * 100).toFixed(1).replace(".", ",")}%`);
const odds = (x: number) => x.toFixed(2).replace(".", ",");

export function buildFactSheet(
  a: AnalysisResult,
  ev: { sport: Sport; homeName: string; awayName: string; competitionName: string; startTime: string },
): FactSheet {
  const p = a.pick!;
  const support = new Set(a.detail.supporting);
  const risk = new Set(a.detail.risks);
  const facts = a.detail.facts.map((f) => ({
    id: f.id,
    topic: f.topic,
    supports: support.has(f.id) ? ("pick" as const) : risk.has(f.id) ? ("against" as const) : ("context" as const),
    text: f.text,
    values: f.values,
  }));
  const alternatives = a.detail.alternatives.map((c: Candidate, i) => ({
    id: `alt-${i + 1}`,
    label: describePick(c.market, c.selection, c.line, ev.homeName, ev.awayName, ev.sport),
    price: odds(c.bestPrice),
    blended: pct(c.blended),
    ev: evs(c.ev),
    inRange: c.inRange,
  }));
  return {
    event: { sport: ev.sport, home: ev.homeName, away: ev.awayName, competition: ev.competitionName, start: ev.startTime },
    pick: {
      label: describePick(p.market, p.selection, p.line, ev.homeName, ev.awayName, ev.sport),
      market: MARKET_LABEL[p.market],
      price: odds(p.price),
      bookmaker: p.bookmaker,
    },
    model: {
      method: a.detail.method,
      modelProb: pct(a.modelProb),
      marketProb: pct(a.marketProb),
      blendedProb: pct(a.blendedProb),
      ev: evs(a.ev),
    },
    facts,
    alternatives,
    missing: a.detail.missing,
  };
}

/** Deterministic narrative assembled strictly from the fact sheet. */
export function templateNarrative(fs: FactSheet): Narrative {
  const support = fs.facts.filter((f) => f.supports === "pick");
  const against = fs.facts.filter((f) => f.supports === "against");
  const form = fs.facts.filter((f) => f.topic === "form");
  const abs = fs.facts.filter((f) => f.topic === "absences" || (f.topic === "missing" && f.text.includes(MISSING_INJURIES)));
  const chosenAlt = fs.alternatives.find((x) => x.label === fs.pick.label);
  const others = fs.alternatives.filter((x) => x.label !== fs.pick.label).slice(0, 3);
  return {
    summary: `${fs.pick.label} @ ${fs.pick.price}. Model (${fs.model.method ?? "—"}) szacuje ${fs.model.modelProb}, rynek po usunięciu marży ${fs.model.marketProb}; po połączeniu ${fs.model.blendedProb}, wartość ${fs.model.ev} na jednostkę. To estymacja, nie pewność.`,
    why: support.slice(0, 5).map((f) => ({ text: f.text, facts: [f.id] })),
    form: form.length
      ? { text: form.map((f) => f.text).join(" "), facts: form.map((f) => f.id) }
      : { text: "Brak danych o ostatnich meczach.", facts: [] },
    absences: abs.length
      ? { text: abs.map((f) => f.text).join(" "), facts: abs.map((f) => f.id) }
      : { text: "Źródło nie zgłasza istotnych nieobecności.", facts: [] },
    lossScenario: against.length
      ? against.slice(0, 4).map((f) => ({ text: f.text, facts: [f.id] }))
      : [{ text: "Brak istotnych sygnałów ostrzegawczych w danych — ryzyko wynika z naturalnej zmienności wyniku przy tym kursie.", facts: [] }],
    marketChoice: {
      text: others.length
        ? `Wybrany rynek ma najwyższą wartość (${chosenAlt?.ev ?? fs.model.ev}) wśród rynków w przedziale kursowym. Alternatywy: ${others
            .map((o) => `${o.label} @ ${o.price} (szac. ${o.blended}, wartość ${o.ev}${o.inRange ? "" : ", poza przedziałem"})`)
            .join("; ")}.`
        : "W tym spotkaniu tylko ten rynek mieści się w przedziale kursowym i jest wyceniany przez model.",
      facts: others.map((o) => o.id),
    },
  };
}

/** Numbers like 1,25 / 1.25 / 62% / 3 normalised for comparison. */
function numbers(s: string) {
  return (s.match(/\d+(?:[.,]\d+)?/g) ?? []).map((n) => n.replace(",", "."));
}

/**
 * Rejects any narrative that cites unknown facts or quotes a number that is
 * not present in the cited facts, the pick, or the model block.
 */
export function guardNarrative(n: Narrative, fs: FactSheet): { ok: true } | { ok: false; reason: string } {
  const factById = new Map(fs.facts.map((f) => [f.id, f]));
  const altById = new Map(fs.alternatives.map((a) => [a.id, a]));
  const global = new Set(
    numbers([fs.pick.label, fs.pick.price, fs.model.modelProb, fs.model.marketProb, fs.model.blendedProb, fs.model.ev, fs.event.home, fs.event.away, fs.event.competition].join(" ")),
  );
  const check = (text: string, ids: string[], label: string): string | null => {
    for (const id of ids) if (!factById.has(id) && !altById.has(id)) return `${label}: nieznany fakt ${id}`;
    const allowed = new Set(global);
    for (const id of ids) {
      const f = factById.get(id);
      if (f) numbers(`${f.text} ${f.values.join(" ")}`).forEach((x) => allowed.add(x));
      const a = altById.get(id);
      if (a) numbers(`${a.label} ${a.price} ${a.blended} ${a.ev}`).forEach((x) => allowed.add(x));
    }
    for (const num of numbers(text)) if (!allowed.has(num)) return `${label}: liczba ${num} nie występuje w cytowanych faktach`;
    return null;
  };
  const items: Array<[string, string[], string]> = [
    [n.summary, [...fs.facts.map((f) => f.id)], "summary"],
    ...n.why.map((w, i) => [w.text, w.facts, `why[${i}]`] as [string, string[], string]),
    [n.form.text, n.form.facts, "form"],
    [n.absences.text, n.absences.facts, "absences"],
    ...n.lossScenario.map((w, i) => [w.text, w.facts, `loss[${i}]`] as [string, string[], string]),
    [n.marketChoice.text, n.marketChoice.facts, "marketChoice"],
  ];
  for (const [t, ids, l] of items) {
    const err = check(t, ids, l);
    if (err) return { ok: false, reason: err };
  }
  if (n.why.length === 0) return { ok: false, reason: "brak argumentów" };
  if (n.why.some((w) => w.facts.length === 0)) return { ok: false, reason: "argument bez źródła" };
  const injuriesMissing = fs.facts.some((f) => f.text.includes(MISSING_INJURIES));
  if (injuriesMissing && !n.absences.text.includes(MISSING_INJURIES)) {
    return { ok: false, reason: "pominięto brak informacji o kontuzjach" };
  }
  return { ok: true };
}

export function describeMarket(m: Market, s: Selection) {
  return `${MARKET_LABEL[m]} (${s})`;
}

export type { Fact };
