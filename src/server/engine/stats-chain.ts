import "server-only";
import type { Sport } from "@/lib/domain";
import { env } from "../env";
import { SourceError } from "../lib/http";
import { logger } from "../lib/logger";
import { apiSportsCalendar, apiSportsStats } from "../providers/apisports";
import { apiTennisCalendar, apiTennisStats } from "../providers/apitennis";
import { flashscoreDossier, flashscoreInfo, fsCounters, listFlashscoreDay, resetFsCounters, type FsCandidate } from "../providers/flashscore";
import { matchEvent, type MatchSubject } from "../providers/matching";
import type { CalendarProvider, EventDossier, NormalizedEvent, StatsProvider } from "../providers/types";
import type { SourceAttempt } from "./coverage";
import { runModel } from "./models";

/**
 * Statistics with fallback. For every event, the configured statistics
 * sources are asked in order; each one first has to IDENTIFY the event in its
 * own catalogue (central matcher, several criteria, ambiguity refused), then
 * supply a dossier. A source that fails, cannot identify the event or has no
 * data never ends the analysis — the next source is asked, and later sources
 * also fill gaps (H2H, absences, metrics) the first one left.
 */

interface Candidate extends MatchSubject {
  label: string;
  externalId: string;
  payload: unknown;
}

interface StatsSource {
  id: string;
  name: string;
  sports: Sport[];
  /** Events of one sport on one day, as this source lists them. */
  list(date: string, sport: Sport, asOf: Date): Promise<Candidate[]>;
  dossier(sport: Sport, c: Candidate, target: TargetEvent, asOf: Date): Promise<EventDossier | null>;
  /** Native events of this source need no matching. */
  owns?(ev: TargetEvent): boolean;
  nativeDossier?(ev: TargetEvent, asOf: Date): Promise<EventDossier | null>;
}

export interface TargetEvent {
  id: string;
  source: string;
  sourceEventId: string;
  sport: Sport;
  home: string;
  away: string;
  startTime: string;
  competition: string;
  country: string | null;
  normalized: NormalizedEvent;
}

const INDIVIDUAL: Sport[] = ["tennis", "table_tennis", "badminton"];

function licensed(cal: CalendarProvider, stats: StatsProvider, name: string): StatsSource {
  return {
    id: cal.info.id,
    name,
    sports: cal.info.sports,
    async list(date, sport, asOf) {
      const evs = await cal.fetchEvents(date, [sport], asOf);
      return evs.map((e) => ({
        home: e.home.name,
        away: e.away.name,
        startTime: e.startTime,
        competition: e.competition.name,
        country: e.competition.country,
        individual: INDIVIDUAL.includes(sport),
        label: `${e.home.name} – ${e.away.name} (${e.competition.name})`,
        externalId: e.sourceEventId,
        payload: e,
      }));
    },
    dossier: (_sport, c, target, asOf) => stats.fetchDossier({ ...(c.payload as NormalizedEvent), id: target.id }, asOf),
    owns: (ev) => ev.source === cal.info.id,
    nativeDossier: (ev, asOf) => stats.fetchDossier({ ...ev.normalized, id: ev.id }, asOf),
  };
}

const flashscoreSource: StatsSource = {
  id: flashscoreInfo.id,
  name: "Flashscore",
  sports: flashscoreInfo.sports,
  async list(date, sport, asOf) {
    const list = await listFlashscoreDay(sport, date, asOf);
    return list.map((c: FsCandidate) => ({
      ...c,
      label: `${c.home} – ${c.away} (${c.competition})`,
      externalId: c.match.id,
      payload: c.match,
    }));
  },
  dossier: (sport, c, _t, asOf) => flashscoreDossier(sport, (c.payload as FsCandidate["match"]), false, asOf),
};

/** Configured statistics sources, in fallback order. */
export function statsSources(): StatsSource[] {
  return [
    env.flashscore ? flashscoreSource : null,
    env.apiSportsKey ? licensed(apiSportsCalendar, apiSportsStats, "API-Sports") : null,
    env.apiTennisKey ? licensed(apiTennisCalendar, apiTennisStats, "api-tennis.com") : null,
  ].filter((x): x is StatsSource => x != null);
}

export function swapDossier(d: EventDossier): EventDossier {
  return {
    ...d,
    home: d.away,
    away: d.home,
    h2h: d.h2h?.map((x) => ({ ...x, sameVenue: !x.sameVenue, winner: x.winner === "home" ? "away" : x.winner === "away" ? "home" : "draw" })) ?? null,
  };
}

/** What a dossier still lacks that another source could add. */
function gaps(d: EventDossier | null): string[] {
  if (!d) return ["all"];
  const out: string[] = [];
  if (runModel(d)?.tier !== "full") out.push("advanced");
  if (d.home.absences === null || d.away.absences === null) out.push("injuries");
  if (d.h2h === null) out.push("h2h");
  if (d.home.recent.length < 5 || d.away.recent.length < 5) out.push("history");
  if (d.lineups.status === "unknown") out.push("lineups");
  return out;
}

/** Fill what `base` lacks from `extra`; never overwrite data `base` already has. */
export function mergeDossiers(base: EventDossier, extra: EventDossier): { merged: EventDossier; added: string[] } {
  const added: string[] = [];
  const side = (s: "home" | "away") => {
    const b = base[s];
    const e = extra[s];
    const metrics = { ...b.metrics };
    let newMetric = false;
    for (const [k, v] of Object.entries(e.metrics)) {
      if (metrics[k] == null && v != null) {
        metrics[k] = v;
        newMetric = true;
      }
    }
    if (newMetric) added.push(`metryki (${s === "home" ? "gospodarz" : "gość"})`);
    const recent = b.recent.length >= 5 || e.recent.length <= b.recent.length ? b.recent : e.recent;
    if (recent !== b.recent) added.push("historia meczów");
    const absences = b.absences ?? e.absences;
    if (b.absences === null && e.absences !== null) added.push("kontuzje");
    return {
      ...b,
      metrics,
      recent,
      sample: Math.max(b.sample, e.sample),
      absences,
      standing: b.standing ?? e.standing,
      restDays: b.restDays ?? e.restDays,
      matchesLast14d: b.matchesLast14d ?? e.matchesLast14d,
      rating: b.rating ?? e.rating,
    };
  };
  const merged: EventDossier = {
    ...base,
    home: side("home"),
    away: side("away"),
    h2h: base.h2h ?? extra.h2h,
    lineups: base.lineups.status === "unknown" ? extra.lineups : base.lineups,
    context: {
      ...base.context,
      leagueAvg: base.context.leagueAvg ?? extra.context.leagueAvg,
      surface: base.context.surface ?? extra.context.surface,
      bestOf: base.context.bestOf ?? extra.context.bestOf,
      weather: base.context.weather ?? extra.context.weather,
      stage: base.context.stage ?? extra.context.stage,
      importance: base.context.importance === "unknown" ? extra.context.importance : base.context.importance,
    },
    sources: [...new Set([...base.sources, ...extra.sources])],
  };
  if (base.h2h === null && extra.h2h !== null) added.push("H2H");
  if (base.lineups.status === "unknown" && extra.lineups.status !== "unknown") added.push("składy");
  return { merged, added: [...new Set(added)] };
}

export interface ProviderTally {
  source: string;
  name: string;
  sports: Set<string>;
  competitions: Set<string>;
  listed: number;
  matched: number;
  ambiguous: number;
  notFound: number;
  noData: number;
  errors: number;
  rateLimited: number;
  lastError: string | null;
  ms: number;
}

export interface StatsChainResult {
  dossiers: Map<string, EventDossier>;
  attempts: Map<string, SourceAttempt[]>;
  links: Array<{ source: string; externalId: string; eventId: string; confidence: number; evidence: unknown }>;
  tallies: ProviderTally[];
  counters: { requests: number; cacheHits: number; rateLimited: number; errors: number; lastError: string | null };
}

const describeError = (e: unknown) => (e instanceof Error ? e.message : String(e));
const isRateLimit = (e: unknown) => e instanceof SourceError && e.status === 429;

export async function collectStats(targets: TargetEvent[], date: string, asOf: Date, concurrency = 4): Promise<StatsChainResult> {
  const sources = statsSources();
  resetFsCounters();
  const lists = new Map<string, Promise<Candidate[]>>();
  const tallies = new Map<string, ProviderTally>(
    sources.map((s) => [s.id, { source: s.id, name: s.name, sports: new Set(), competitions: new Set(), listed: 0, matched: 0, ambiguous: 0, notFound: 0, noData: 0, errors: 0, rateLimited: 0, lastError: null, ms: 0 }]),
  );
  const listFor = (s: StatsSource, sport: Sport) => {
    const k = `${s.id}|${sport}`;
    if (!lists.has(k)) {
      const started = Date.now();
      const t = tallies.get(s.id)!;
      lists.set(
        k,
        s.list(date, sport, asOf).then((xs) => {
          t.sports.add(sport);
          t.listed += xs.length;
          for (const x of xs) if (x.competition) t.competitions.add(x.competition);
          t.ms += Date.now() - started;
          return xs;
        }),
      );
    }
    return lists.get(k)!;
  };

  const dossiers = new Map<string, EventDossier>();
  const attempts = new Map<string, SourceAttempt[]>();
  const links: StatsChainResult["links"] = [];

  let next = 0;
  const work = async () => {
    while (next < targets.length) {
      const ev = targets[next++];
      const log: SourceAttempt[] = [];
      let dossier: EventDossier | null = null;
      for (const s of sources) {
        const t = tallies.get(s.id)!;
        const base = { source: s.id, name: s.name, confidence: null, externalId: null, label: null } as const;
        if (!s.sports.includes(ev.sport)) {
          log.push({ ...base, outcome: "unsupported_sport", detail: `${s.name} nie obsługuje tej dyscypliny` });
          continue;
        }
        const missing = gaps(dossier);
        if (dossier && missing.length === 0) {
          log.push({ ...base, outcome: "skipped", detail: "Dane z wcześniejszego źródła są kompletne" });
          continue;
        }
        try {
          let got: EventDossier | null = null;
          let attempt: SourceAttempt;
          if (s.owns?.(ev) && s.nativeDossier) {
            got = await s.nativeDossier(ev, asOf);
            attempt = { ...base, outcome: got ? "same_source" : "no_data", confidence: 1, externalId: ev.sourceEventId, detail: got ? "Wydarzenie z tego samego źródła co terminarz" : "Źródło nie zwróciło danych" };
          } else {
            const cands = await listFor(s, ev.sport);
            if (!cands.length) {
              t.notFound++;
              log.push({ ...base, outcome: "out_of_range", detail: `${s.name} nie ma meczów tej dyscypliny w tym dniu (lub dzień poza zakresem)` });
              continue;
            }
            const target: MatchSubject = { home: ev.home, away: ev.away, startTime: ev.startTime, competition: ev.competition, country: ev.country, individual: INDIVIDUAL.includes(ev.sport) };
            const dec = matchEvent(target, cands);
            if (dec.status === "ambiguous") {
              t.ambiguous++;
              log.push({
                ...base,
                outcome: "ambiguous",
                confidence: dec.candidates[0].confidence,
                label: dec.candidates.map((c) => c.candidate.label).join(" | "),
                evidence: dec.evidence,
                detail: `${dec.candidates.length} kandydatów o zbliżonej pewności (${dec.candidates.map((c) => Math.round(c.confidence * 100) + "%").join(", ")})`,
              });
              continue;
            }
            if (dec.status === "not_found") {
              t.notFound++;
              log.push({
                ...base,
                outcome: "not_found",
                confidence: dec.nearest?.confidence ?? null,
                label: dec.nearest?.candidate.label ?? null,
                evidence: dec.nearest?.evidence,
                detail: dec.nearest ? `Najbliższy kandydat poniżej progu identyfikacji` : `Brak meczu o tej godzinie z tymi uczestnikami (${cands.length} meczów u dostawcy)`,
              });
              continue;
            }
            t.matched++;
            const c = dec.candidate;
            got = await s.dossier(ev.sport, c, ev, asOf);
            if (got && dec.evidence.swapped) got = swapDossier(got);
            links.push({ source: s.id, externalId: c.externalId, eventId: ev.id, confidence: dec.confidence, evidence: dec.evidence });
            attempt = {
              ...base,
              outcome: got ? "matched" : "no_data",
              confidence: dec.confidence,
              externalId: c.externalId,
              label: c.label,
              evidence: dec.evidence,
              detail: got
                ? `Δ ${dec.evidence.timeDeltaMin} min · nazwy ${Math.round(dec.evidence.homeSim * 100)}% / ${Math.round(dec.evidence.awaySim * 100)}%${dec.evidence.swapped ? " · odwrócone gospodarz/gość" : ""}`
                : "Wydarzenie zidentyfikowane, ale dostawca nie ma dla niego statystyk",
            };
          }
          if (!got) {
            t.noData++;
            log.push(attempt);
            continue;
          }
          if (!dossier) {
            dossier = got;
            attempt.contributed = ["podstawa dossier"];
          } else {
            const { merged, added } = mergeDossiers(dossier, got);
            dossier = merged;
            attempt.contributed = added.length ? added : ["nic nowego"];
          }
          log.push(attempt);
        } catch (e) {
          const rl = isRateLimit(e);
          if (rl) t.rateLimited++;
          else t.errors++;
          t.lastError = describeError(e);
          log.push({ ...base, outcome: rl ? "rate_limited" : "error", detail: describeError(e) });
          logger.warn("stats source failed", { source: s.id, event: ev.id, error: describeError(e) });
        }
      }
      attempts.set(ev.id, log);
      if (dossier) dossiers.set(ev.id, dossier);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, targets.length) }, work));
  return {
    dossiers,
    attempts,
    links,
    tallies: [...tallies.values()],
    counters: { requests: fsCounters.requests, cacheHits: fsCounters.cacheHits, rateLimited: fsCounters.rateLimited, errors: fsCounters.errors, lastError: fsCounters.lastError },
  };
}
