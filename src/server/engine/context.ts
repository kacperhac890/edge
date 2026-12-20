import type { Sport } from "@/lib/domain";
import { SPORT_METRICS, formatMetric } from "@/lib/metrics";
import type { EventDossier, SideDossier } from "../providers/types";
import { blendedMetric, type Adjust } from "./models";
import { clamp, mean, stdev } from "./math";

/**
 * Contextual analysis: the part of the engine that knows statistics don't
 * tell the whole story. It turns a dossier into
 *  - Facts: verifiable statements with the exact numbers behind them, each
 *    pointing at the side it favours. These are the ONLY material the
 *    narrative layer is allowed to use.
 *  - Adjust: multipliers fed back into the sport model (absences, fatigue).
 *  - Data quality: how much of the picture we actually have.
 */

export type Lean = "home" | "away" | "neutral" | "over" | "under";

export interface Fact {
  id: string;
  /** Grouping used by the UI and the narrative. */
  topic: "form" | "metrics" | "h2h" | "absences" | "schedule" | "lineups" | "motivation" | "venue" | "weather" | "volatility" | "standing" | "missing" | "market";
  lean: Lean;
  /** 0..1 — how much this fact should move a reader. */
  weight: number;
  /** Severity if the fact argues against a pick on the side it opposes. */
  severity?: "red" | "amber";
  /**
   * Missing information, not evidence against: shown as a risk, already priced
   * into data quality, but not counted as a warning when grading.
   */
  unknown?: boolean;
  /** Rejection code raised when this fact opposes the chosen side. */
  code?: "KEY_ABSENCES" | "LINEUP_UNCERTAIN" | "HIGH_VOLATILITY" | "STALE_INFO";
  title: string;
  /** Sentence with the concrete figures. */
  text: string;
  /** The raw figures, as display strings — numbers the narrative may quote. */
  values: string[];
  source: string;
}

export interface ContextResult {
  facts: Fact[];
  adjust: Adjust;
  dataQuality: number;
  qualityNotes: string[];
  missing: string[];
  form: { home: FormLine; away: FormLine };
}

export interface FormLine {
  string: string;
  raw: number;
  adjusted: number;
  avgOpp: number | null;
}

const isTeamSport = (s: Sport) => !["tennis", "table_tennis", "badminton"].includes(s);
const hasDraws = (s: Sport) => ["football", "hockey", "handball", "rugby"].includes(s);
const marginScale: Record<Sport, number> = {
  football: 1.4,
  hockey: 1.8,
  handball: 5,
  rugby: 12,
  basketball: 12,
  baseball: 3,
  volleyball: 1.3,
  tennis: 1.2,
  table_tennis: 1.6,
  badminton: 1,
  cricket: 40,
};

const pl = (x: number, d = 2) => x.toFixed(d).replace(".", ",");
const pct = (x: number) => `${Math.round(x * 100)}%`;

function formLine(side: SideDossier, sport: Sport): FormLine {
  const recent = side.recent.slice(0, 10);
  const pts = recent.map((r) => (r.scored > r.conceded ? 3 : r.scored === r.conceded ? 1 : 0));
  const raw = pts.length ? mean(pts) / 3 : NaN;
  const opp = recent.map((r) => r.opponentStrength).filter((x): x is number => x != null);
  // Strength-of-schedule correction: results against a 0.5 (average) slate
  // stay as they are; against weak opposition they are discounted.
  const sos = opp.length ? mean(opp) : 0.5;
  const adjusted = pts.length ? clamp(raw * (0.6 + 0.8 * sos), 0, 1) : NaN;
  const str = recent
    .slice(0, 6)
    .map((r) => (r.scored > r.conceded ? "W" : r.scored === r.conceded ? (hasDraws(sport) ? "D" : "W") : "L"))
    .join("");
  return { string: str, raw, adjusted, avgOpp: opp.length ? mean(opp.slice(0, 6)) : null };
}

export function analyseContext(
  d: EventDossier,
  names: { home: string; away: string },
  startTime: string,
  asOf: Date,
  tier: number | null,
): ContextResult {
  const facts: Fact[] = [];
  const missing: string[] = [];
  const qualityNotes: string[] = [];
  let quality = 1;
  let n = 0;
  const id = (t: string) => `${t}-${++n}`;
  const side = { home: d.home, away: d.away } as const;
  const nameOf = (s: "home" | "away") => names[s];
  const minutesToStart = (new Date(startTime).getTime() - asOf.getTime()) / 60000;

  // ── Form, opponent-adjusted ──────────────────────────────────────────────
  const form = { home: formLine(d.home, d.sport), away: formLine(d.away, d.sport) };
  for (const s of ["home", "away"] as const) {
    const f = form[s];
    const games = side[s].recent.length;
    if (games < 5) {
      quality -= 0.08;
      qualityNotes.push(`${nameOf(s)}: tylko ${games} ostatnich spotkań w danych`);
    }
    if (!Number.isNaN(f.raw) && f.avgOpp != null) {
      facts.push({
        id: id("form"),
        topic: "form",
        lean: s,
        weight: clamp(f.adjusted, 0, 1) * 0.6,
        title: `Forma: ${nameOf(s)}`,
        text: `${nameOf(s)}: ${f.string} w ostatnich ${Math.min(6, games)} meczach; średnia siła rywali ${pl(f.avgOpp)} (skala 0–1).`,
        values: [f.string, pl(f.avgOpp)],
        source: "recent",
      });
      // Inflated form: good results against weak opposition.
      if (f.raw - f.adjusted > 0.08 && f.raw >= 0.6 && f.avgOpp < 0.42) {
        facts.push({
          id: id("form"),
          topic: "form",
          lean: s === "home" ? "away" : "home",
          weight: 0.45,
          severity: "amber",
          title: "Forma zawyżona przez słabych rywali",
          text: `${nameOf(s)}: wynik z ${Math.min(6, games)} ostatnich meczów wygląda lepiej, niż jest — średnia siła rywali tylko ${pl(f.avgOpp)}; po ważeniu siłą rywali skuteczność spada z ${pct(f.raw)} do ${pct(f.adjusted)}.`,
          values: [pl(f.avgOpp), pct(f.raw), pct(f.adjusted)],
          source: "recent",
        });
      }
    }
  }

  // ── Advanced metrics head-to-head ────────────────────────────────────────
  const defs = SPORT_METRICS[d.sport];
  let shownMetrics = 0;
  let presentDisplay = 0;
  for (const def of defs) {
    const hv = def.model ? blendedMetric(d.home, d.sport, def.key) : d.home.metrics[def.key];
    const av = def.model ? blendedMetric(d.away, d.sport, def.key) : d.away.metrics[def.key];
    if (hv != null && av != null) presentDisplay++;
    if (hv == null || av == null) continue;
    const diff = hv - av;
    const rel = Math.abs(diff) / Math.max(1e-6, (Math.abs(hv) + Math.abs(av)) / 2);
    if (rel < 0.08 || shownMetrics >= 6) continue;
    const favoursHome = def.better === "high" ? diff > 0 : diff < 0;
    shownMetrics++;
    facts.push({
      id: id("metric"),
      topic: "metrics",
      lean: favoursHome ? "home" : "away",
      weight: clamp(rel * (def.model ? 1.6 : 0.9), 0.1, 0.9),
      title: def.label,
      text: `${def.label}: ${nameOf("home")} ${formatMetric(def, hv)} vs ${nameOf("away")} ${formatMetric(def, av)}${def.model ? " (sezon + forma ważona siłą rywali)" : ""}.`,
      values: [formatMetric(def, hv), formatMetric(def, av)],
      source: "season",
    });
  }
  const displayCoverage = presentDisplay / defs.length;
  if (displayCoverage < 0.5) {
    quality -= 0.08;
    qualityNotes.push(`Dostępne tylko ${Math.round(displayCoverage * 100)}% zaawansowanych statystyk dyscypliny`);
  }
  for (const s of ["home", "away"] as const) {
    if (side[s].sample < 6) {
      quality -= 0.07;
      qualityNotes.push(`${nameOf(s)}: statystyki sezonowe z ${side[s].sample} meczów`);
    }
  }

  // Venue split (football / where provided)
  if (!d.context.neutralVenue && d.home.metrics.home_ppg != null && d.away.metrics.away_ppg != null) {
    const hp = d.home.metrics.home_ppg;
    const ap = d.away.metrics.away_ppg;
    if (Math.abs(hp - ap) > 0.4) {
      facts.push({
        id: id("venue"),
        topic: "venue",
        lean: hp > ap ? "home" : "away",
        weight: 0.35,
        title: "Dom / wyjazd",
        text: `${nameOf("home")} u siebie ${pl(hp)} pkt/mecz; ${nameOf("away")} na wyjeździe ${pl(ap)} pkt/mecz.`,
        values: [pl(hp), pl(ap)],
        source: "season",
      });
    }
  }

  // ── Volatility ───────────────────────────────────────────────────────────
  for (const s of ["home", "away"] as const) {
    const margins = side[s].recent.slice(0, 10).map((r) => r.scored - r.conceded);
    if (margins.length >= 5) {
      const sd = stdev(margins) / marginScale[d.sport];
      if (sd > 1.45) {
        facts.push({
          id: id("vol"),
          topic: "volatility",
          lean: s === "home" ? "away" : "home",
          weight: 0.4,
          severity: sd > 1.9 ? "red" : "amber",
          code: sd > 1.9 ? "HIGH_VOLATILITY" : undefined,
          title: "Duża zmienność wyników",
          text: `${nameOf(s)}: odchylenie bilansu w ostatnich ${margins.length} meczach to ${pl(stdev(margins), 1)} (${pl(sd, 2)}× typowej skali dyscypliny).`,
          values: [pl(stdev(margins), 1), pl(sd, 2)],
          source: "recent",
        });
      }
    }
  }

  // ── H2H with time decay ──────────────────────────────────────────────────
  if (d.h2h === null) {
    missing.push("h2h");
  } else if (d.h2h.length > 0) {
    const now = asOf.getTime();
    const ages = d.h2h.map((m) => (now - new Date(m.date).getTime()) / (365.25 * 864e5));
    const w = ages.map((a) => Math.pow(0.5, a / 1.5));
    const hw = d.h2h.reduce((acc, m, i) => acc + (m.winner === "home" ? w[i] : 0), 0);
    const aw = d.h2h.reduce((acc, m, i) => acc + (m.winner === "away" ? w[i] : 0), 0);
    const rec = {
      h: d.h2h.filter((m) => m.winner === "home").length,
      dr: d.h2h.filter((m) => m.winner === "draw").length,
      a: d.h2h.filter((m) => m.winner === "away").length,
    };
    const newest = Math.min(...ages);
    const effective = w.reduce((a, b) => a + b, 0);
    const recStr = hasDraws(d.sport) ? `${rec.h}-${rec.dr}-${rec.a}` : `${rec.h}-${rec.a}`;
    facts.push({
      id: id("h2h"),
      topic: "h2h",
      lean: hw > aw * 1.3 ? "home" : aw > hw * 1.3 ? "away" : "neutral",
      weight: clamp(effective / 4, 0.05, 0.35),
      title: "Bezpośrednie pojedynki",
      text: `H2H (${d.h2h.length} meczów): ${recStr} z perspektywy ${nameOf("home")}; najnowszy sprzed ${pl(newest, 1)} roku, efektywna waga po wygaszaniu w czasie ${pl(effective, 1)} meczu.`,
      values: [recStr, pl(newest, 1), pl(effective, 1)],
      source: "h2h",
    });
    if (newest > 2) {
      facts.push({
        id: id("h2h"),
        topic: "h2h",
        lean: "neutral",
        weight: 0.1,
        title: "H2H o ograniczonej wartości",
        text: `Ostatni bezpośredni mecz odbył się ${pl(newest, 1)} roku temu — składy i trenerzy mogli się zmienić, więc H2H ma niewielką wagę.`,
        values: [pl(newest, 1)],
        source: "h2h",
      });
    }
  }

  // ── Absences ─────────────────────────────────────────────────────────────
  const adjust: Adjust = { home: { offense: 1, leak: 1 }, away: { offense: 1, leak: 1 } };
  for (const s of ["home", "away"] as const) {
    const abs = side[s].absences;
    if (abs === null) {
      if (isTeamSport(d.sport)) {
        missing.push(`absences_${s}`);
        quality -= 0.06;
        facts.push({
          id: id("abs"),
          topic: "missing",
          lean: "neutral",
          weight: 0.2,
          severity: "amber",
          unknown: true,
          title: "Brak danych kadrowych",
          text: `${nameOf(s)}: Brak potwierdzonych informacji o kontuzjach.`,
          values: [],
          source: "absences",
        });
      }
      continue;
    }
    const load = abs.reduce((a, x) => a + x.importance * (x.status === "out" ? 1 : 0.45), 0);
    if (abs.length === 0) continue;
    adjust[s].offense *= clamp(1 - 0.32 * load, 0.7, 1);
    adjust[s].leak *= clamp(1 + 0.16 * load, 1, 1.18);
    const key = abs.filter((x) => x.importance >= 0.2).sort((a, b) => b.importance - a.importance);
    const list = abs
      .slice(0, 4)
      .map((x) => `${x.player} (${[x.role, reasonPl(x.reason), x.status === "doubtful" ? "niepewny" : "", x.confirmed ? "" : "niepotwierdzone"].filter(Boolean).join(", ")})`)
      .join("; ");
    facts.push({
      id: id("abs"),
      topic: "absences",
      lean: s === "home" ? "away" : "home",
      weight: clamp(load, 0.1, 0.8),
      severity: load >= 0.55 || key.length >= 3 ? "red" : key.length ? "amber" : undefined,
      code: load >= 0.55 || key.length >= 3 ? "KEY_ABSENCES" : undefined,
      title: `Nieobecności: ${nameOf(s)}`,
      text: `${nameOf(s)}: ${list}. Szacowany udział nieobecnych w grze zespołu: ${pct(clamp(load, 0, 1))}.`,
      values: [pct(clamp(load, 0, 1))],
      source: "absences",
    });
  }

  // ── Rest / schedule load ─────────────────────────────────────────────────
  const restH = d.home.restDays;
  const restA = d.away.restDays;
  const tight = d.sport === "basketball" || d.sport === "hockey" ? 1 : d.sport === "tennis" || d.sport === "table_tennis" || d.sport === "badminton" ? 0 : 3;
  for (const s of ["home", "away"] as const) {
    const r = side[s].restDays;
    const m14 = side[s].matchesLast14d;
    if (r == null) continue;
    const congested = r <= tight || (m14 != null && m14 >= (d.sport === "basketball" || d.sport === "hockey" ? 7 : 5));
    if (congested) {
      adjust[s].offense *= 0.965;
      adjust[s].leak *= 1.03;
      facts.push({
        id: id("sched"),
        topic: "schedule",
        lean: s === "home" ? "away" : "home",
        weight: 0.3,
        severity: "amber",
        title: "Obciążenie terminarzem",
        text: `${nameOf(s)}: ${r} dni odpoczynku${m14 != null ? `, ${m14} meczów w 14 dni` : ""}.`,
        values: [String(r), ...(m14 != null ? [String(m14)] : [])],
        source: "schedule",
      });
    }
  }
  if (restH != null && restA != null && Math.abs(restH - restA) >= 2) {
    facts.push({
      id: id("sched"),
      topic: "schedule",
      lean: restH > restA ? "home" : "away",
      weight: 0.2,
      title: "Różnica odpoczynku",
      text: `Odpoczynek: ${nameOf("home")} ${restH} dni, ${nameOf("away")} ${restA} dni.`,
      values: [String(restH), String(restA)],
      source: "schedule",
    });
  } else if (restH == null || restA == null) {
    missing.push("schedule");
  }
  const loadKey = d.sport === "tennis" ? "load_sets_7d" : d.sport === "table_tennis" ? "load_matches_3d" : d.sport === "badminton" ? "load_matches_7d" : null;
  if (loadKey) {
    const lh = d.home.metrics[loadKey];
    const la = d.away.metrics[loadKey];
    if (lh != null && la != null && Math.abs(lh - la) >= 3) {
      const heavier = lh > la ? "home" : "away";
      adjust[heavier].offense *= 0.97;
      facts.push({
        id: id("sched"),
        topic: "schedule",
        lean: heavier === "home" ? "away" : "home",
        weight: 0.3,
        severity: Math.abs(lh - la) >= 6 ? "amber" : undefined,
        title: "Obciążenie turniejowe",
        text: `${nameOf("home")}: ${Math.round(lh)}, ${nameOf("away")}: ${Math.round(la)} (${SPORT_METRICS[d.sport].find((x) => x.key === loadKey)?.label.toLowerCase()}).`,
        values: [String(Math.round(lh)), String(Math.round(la))],
        source: "schedule",
      });
    }
  }

  // ── Lineups ──────────────────────────────────────────────────────────────
  if (isTeamSport(d.sport)) {
    if (d.lineups.status === "confirmed") {
      facts.push({ id: id("lu"), topic: "lineups", lean: "neutral", weight: 0.15, title: "Składy potwierdzone", text: "Składy wyjściowe potwierdzone przez źródło.", values: [], source: "lineups" });
    } else if (d.lineups.status === "unknown") {
      const near = minutesToStart < 75;
      if (near) quality -= 0.06;
      facts.push({
        id: id("lu"),
        topic: "lineups",
        lean: "neutral",
        // A risk, never a rejection on its own: many leagues never publish line-ups.
        weight: near ? 0.3 : 0.2,
        severity: "amber",
        // Far from kick-off nobody knows the line-ups yet; the pre-match recheck verifies them.
        unknown: !near,
        title: "Brak informacji o składach",
        text: near
          ? `Do rozpoczęcia ${Math.max(0, Math.round(minutesToStart))} min, a składy nie są znane.`
          : "Składy niepotwierdzone — EDGE sprawdzi je ponownie przed rozpoczęciem.",
        values: near ? [String(Math.max(0, Math.round(minutesToStart)))] : [],
        source: "lineups",
      });
    } else {
      facts.push({ id: id("lu"), topic: "lineups", lean: "neutral", weight: 0.1, title: "Składy przewidywane", text: "Dostępne przewidywane składy (niepotwierdzone).", values: [], source: "lineups" });
    }
  }

  // ── Motivation / stakes ──────────────────────────────────────────────────
  if (d.context.importance === "low") {
    facts.push({
      id: id("mot"),
      topic: "motivation",
      lean: "neutral",
      weight: 0.3,
      severity: "amber",
      title: "Niska stawka meczu",
      text: `Mecz o niskiej stawce${d.context.stage ? ` (${d.context.stage})` : ""} — możliwa rotacja i mniejsze zaangażowanie faworyta.`,
      values: [],
      source: "context",
    });
  } else if (d.context.importance === "high") {
    facts.push({ id: id("mot"), topic: "motivation", lean: "neutral", weight: 0.15, title: "Wysoka stawka", text: `Mecz o wysokiej stawce${d.context.stage ? ` (${d.context.stage})` : ""}.`, values: [], source: "context" });
  } else if (d.context.importance === "unknown") {
    missing.push("importance");
  }

  // ── Standing ─────────────────────────────────────────────────────────────
  if (d.home.standing && d.away.standing) {
    const hs = d.home.standing;
    const as = d.away.standing;
    if (Math.abs(hs.position - as.position) >= 4) {
      facts.push({
        id: id("tbl"),
        topic: "standing",
        lean: hs.position < as.position ? "home" : "away",
        weight: 0.15,
        title: "Tabela",
        text: `Tabela: ${nameOf("home")} ${hs.position}. (${hs.points} pkt / ${hs.played} m.), ${nameOf("away")} ${as.position}. (${as.points} pkt / ${as.played} m.).`,
        values: [String(hs.position), String(as.position), String(hs.points), String(as.points)],
        source: "standings",
      });
    }
  }

  // ── Weather ──────────────────────────────────────────────────────────────
  if (d.context.weather) {
    const w = d.context.weather;
    if (w.windKmh >= 35 || w.precipitationMm >= 5) {
      facts.push({
        id: id("wx"),
        topic: "weather",
        lean: "under",
        weight: 0.35,
        severity: "amber",
        title: "Warunki pogodowe",
        text: `Prognoza: ${w.condition}, wiatr ${Math.round(w.windKmh)} km/h, opad ${pl(w.precipitationMm, 1)} mm — zwykle mniej bramek/punktów i więcej przypadkowości.`,
        values: [String(Math.round(w.windKmh)), pl(w.precipitationMm, 1)],
        source: "weather",
      });
    }
  }

  // ── Freshness / competition level ────────────────────────────────────────
  const ageH = (asOf.getTime() - new Date(d.fetchedAt).getTime()) / 36e5;
  if (ageH > 12) {
    quality -= 0.12;
    facts.push({
      id: id("fresh"),
      topic: "missing",
      lean: "neutral",
      weight: 0.3,
      severity: "red",
      code: "STALE_INFO",
      title: "Nieaktualne dane",
      text: `Statystyki pobrano ${Math.round(ageH)} h temu.`,
      values: [String(Math.round(ageH))],
      source: "freshness",
    });
  }
  if (tier != null && tier >= 3) {
    quality -= 0.05;
    qualityNotes.push("Niższy poziom rozgrywek — mniej wiarygodne statystyki");
  }

  return {
    facts,
    adjust,
    dataQuality: clamp(quality, 0, 1),
    qualityNotes,
    missing,
    form,
  };
}

function reasonPl(r: string) {
  return r === "injury" ? "kontuzja" : r === "suspension" ? "zawieszenie" : r === "illness" ? "choroba" : "inne";
}
