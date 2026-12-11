import type { Bookmaker, Sport } from "@/lib/domain";
import { SPORT_METRICS } from "@/lib/metrics";
import type { MatchEvidence } from "../providers/matching";
import type { EventDossier } from "../providers/types";

/**
 * Data coverage: what we actually know about one event, item by item, and
 * which sources were asked with what result. Deliberately categorical — no
 * synthetic "completeness %": each item is OK / PARTIAL / UNKNOWN / NOT_AVAILABLE
 * by an explicit rule written next to it.
 */

export type CoverageState = "OK" | "PARTIAL" | "UNKNOWN" | "NOT_AVAILABLE";
export type DataStatus = "READY" | "PARTIAL" | "INSUFFICIENT" | "MATCHING_ERROR";

export const DATA_STATUS_LABEL: Record<DataStatus, string> = {
  READY: "Dane wystarczające do pełnej analizy",
  PARTIAL: "Dane częściowe — analiza z ograniczeniami",
  INSUFFICIENT: "Brak wystarczających danych sportowych",
  MATCHING_ERROR: "Błąd łączenia danych między dostawcami",
};

export type AttemptOutcome =
  | "same_source"
  | "matched"
  | "ambiguous"
  | "not_found"
  | "unsupported_sport"
  | "out_of_range"
  | "no_data"
  | "error"
  | "rate_limited"
  | "skipped";

export const ATTEMPT_LABEL: Record<AttemptOutcome, string> = {
  same_source: "to samo źródło co terminarz",
  matched: "dopasowano",
  ambiguous: "dopasowanie niejednoznaczne — nie przypisano",
  not_found: "nie znaleziono wydarzenia u dostawcy",
  unsupported_sport: "dostawca nie obsługuje dyscypliny",
  out_of_range: "data poza zakresem dostawcy",
  no_data: "dopasowano, ale brak danych",
  error: "błąd połączenia",
  rate_limited: "przekroczony limit zapytań",
  skipped: "pominięto (dane już kompletne)",
};

export interface SourceAttempt {
  source: string;
  name: string;
  outcome: AttemptOutcome;
  /** Identification confidence 0..1 for matched/ambiguous/nearest. */
  confidence: number | null;
  externalId: string | null;
  /** What the provider calls the event, for the "is this the same match?" check. */
  label: string | null;
  detail: string;
  evidence?: MatchEvidence;
  /** What this source contributed to the dossier. */
  contributed?: string[];
}

export interface CoverageItem {
  key: "schedule" | "odds" | "history" | "advanced" | "standings" | "lineups" | "injuries" | "h2h";
  label: string;
  state: CoverageState;
  note: string;
}

export interface DataCoverage {
  status: DataStatus;
  items: CoverageItem[];
  attempts: SourceAttempt[];
  modelTier: "full" | "results" | null;
  reasons: string[];
}

const RESULT_KEYS = new Set(["goals_for", "goals_against", "points_for", "points_against", "runs_for", "runs_against", "sets_won_pct"]);

/** Advanced (non-result) metrics present for a side, season or recent. */
function advancedKeys(d: EventDossier, side: "home" | "away") {
  const s = d[side];
  const keys = new Set<string>();
  for (const def of SPORT_METRICS[d.sport]) {
    if (RESULT_KEYS.has(def.key)) continue;
    if (s.metrics[def.key] != null || s.recent.filter((r) => r.metrics?.[def.key] != null).length >= 3) keys.add(def.key);
  }
  return keys;
}

export function advancedAvailable(d: EventDossier) {
  const h = advancedKeys(d, "home");
  const a = advancedKeys(d, "away");
  return [...h].filter((k) => a.has(k));
}

export function computeCoverage(input: {
  sport: Sport;
  calendarSource: string;
  quotes: Array<{ bookmaker: Bookmaker; available: boolean; price: number }>;
  inRange: boolean;
  dossier: EventDossier | null;
  attempts: SourceAttempt[];
  modelTier: "full" | "results" | null;
}): DataCoverage {
  const { dossier: d, attempts } = input;
  const items: CoverageItem[] = [];
  const reasons: string[] = [];

  items.push({ key: "schedule", label: "Terminarz", state: "OK", note: `źródło: ${input.calendarSource}` });

  const books = new Set(input.quotes.filter((q) => q.available).map((q) => q.bookmaker));
  items.push({
    key: "odds",
    label: "Kursy",
    state: books.size ? (input.inRange ? "OK" : "PARTIAL") : "NOT_AVAILABLE",
    note: books.size ? `${[...books].join(", ")}${input.inRange ? "" : " — brak rynku w przedziale kursowym"}` : "brak aktualnych kursów",
  });

  if (!d) {
    for (const [key, label] of [
      ["history", "Historia spotkań"],
      ["advanced", "Statystyki zaawansowane"],
      ["standings", "Tabela"],
      ["lineups", "Składy"],
      ["injuries", "Kontuzje"],
      ["h2h", "H2H"],
    ] as const) {
      items.push({ key, label, state: key === "lineups" || key === "injuries" ? "UNKNOWN" : "NOT_AVAILABLE", note: "brak danych z żadnego źródła statystyk" });
    }
  } else {
    const hr = d.home.recent.length;
    const ar = d.away.recent.length;
    items.push({
      key: "history",
      label: "Historia spotkań",
      state: hr >= 5 && ar >= 5 ? "OK" : hr || ar ? "PARTIAL" : "NOT_AVAILABLE",
      note: `${hr} / ${ar} ostatnich meczów (gospodarz / gość)`,
    });
    const adv = advancedAvailable(d);
    items.push({
      key: "advanced",
      label: "Statystyki zaawansowane",
      state: input.modelTier === "full" && adv.length ? "OK" : adv.length ? "PARTIAL" : "NOT_AVAILABLE",
      note: adv.length ? `dostępne: ${adv.slice(0, 6).join(", ")}${adv.length > 6 ? "…" : ""}` : "dostawca nie publikuje statystyk meczowych dla tej rozgrywki",
    });
    items.push({
      key: "standings",
      label: "Tabela",
      state: d.home.standing && d.away.standing ? "OK" : d.home.standing || d.away.standing ? "PARTIAL" : "NOT_AVAILABLE",
      note: d.home.standing && d.away.standing ? `miejsca ${d.home.standing.position} i ${d.away.standing.position} z ${d.home.standing.of}` : "brak tabeli (puchar, turniej lub brak danych)",
    });
    items.push({
      key: "lineups",
      label: "Składy",
      state: d.lineups.status === "confirmed" ? "OK" : d.lineups.status === "predicted" ? "PARTIAL" : "UNKNOWN",
      note: d.lineups.status === "confirmed" ? "potwierdzone" : d.lineups.status === "predicted" ? "przewidywane" : "niepotwierdzone — uwzględnione jako ryzyko",
    });
    const ha = d.home.absences;
    const aa = d.away.absences;
    items.push({
      key: "injuries",
      label: "Kontuzje",
      state: ha && aa ? "OK" : ha || aa ? "PARTIAL" : "UNKNOWN",
      note: ha && aa ? `${ha.length} / ${aa.length} nieobecnych` : "Brak potwierdzonych informacji o kontuzjach",
    });
    items.push({ key: "h2h", label: "H2H", state: d.h2h?.length ? "OK" : "NOT_AVAILABLE", note: d.h2h?.length ? `${d.h2h.length} spotkań` : "brak wcześniejszych spotkań w danych" });
  }

  // ── Decision on the data, before any judgement of the bet ──
  let status: DataStatus;
  const ambiguous = attempts.filter((a) => a.outcome === "ambiguous");
  const nearMiss = attempts.filter((a) => a.outcome === "not_found" && (a.confidence ?? 0) >= 0.55);
  const historyOk = items.find((i) => i.key === "history")?.state;
  if (!d) {
    if (ambiguous.length || nearMiss.length) {
      status = "MATCHING_ERROR";
      for (const a of ambiguous) reasons.push(`${a.name}: kilka równie prawdopodobnych wydarzeń — dane nie zostały przypisane automatycznie.`);
      for (const a of nearMiss) reasons.push(`${a.name}: najbliższy kandydat „${a.label}” ma pewność identyfikacji ${Math.round((a.confidence ?? 0) * 100)}% — poniżej progu; możliwa inna pisownia nazw.`);
    } else {
      status = "INSUFFICIENT";
      const asked = attempts.filter((a) => a.outcome !== "unsupported_sport");
      reasons.push(asked.length ? `Sprawdzone źródła: ${asked.map((a) => `${a.name} (${ATTEMPT_LABEL[a.outcome]})`).join("; ")}.` : "Żadne skonfigurowane źródło statystyk nie obsługuje tej dyscypliny.");
    }
  } else if (!input.modelTier || historyOk === "NOT_AVAILABLE") {
    status = "INSUFFICIENT";
    reasons.push("Dostępne dane nie wystarczają nawet do modelu opartego na wynikach (za mało rozegranych meczów).");
  } else if (input.modelTier === "full" && historyOk === "OK") {
    status = "READY";
  } else {
    status = "PARTIAL";
    if (input.modelTier === "results") reasons.push("Model oparty wyłącznie na wynikach — brak zaawansowanych statystyk dla tej rozgrywki.");
    if (historyOk === "PARTIAL") reasons.push("Krótka historia meczów co najmniej jednej strony.");
  }
  return { status, items, attempts, modelTier: input.modelTier, reasons };
}
