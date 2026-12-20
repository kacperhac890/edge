import { and, desc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { describePick, type Bookmaker, type Market, type Selection, type Sport } from "@/lib/domain";
import type { Settings } from "@/lib/settings-schema";
import { warsawDate } from "@/lib/time";
import { claudeAvailable, claudeNarrative } from "../ai/claude";
import { getDb, schema, type Db } from "../db";
import type { RunCounts, RunStep } from "../db/schema";
import { logger } from "../lib/logger";
import { matchEvent } from "../providers/matching";
import { activeProviders } from "../providers/registry";
import type { EventDossier, NormalizedEvent, OddsEvent, OddsQuoteInput } from "../providers/types";
import { loadSettings } from "../settings";
import { shortProfile, type CouponKind } from "@/lib/settings-schema";
import { env } from "../env";
import { buildCoupons, roundOdds, validateCoupon, type BuiltCoupon, type CheckResult, type LegCandidate } from "./coupons";
import { buildFactSheet, templateNarrative } from "./narrative";
import { settleCoupon, settlePick } from "./settlement";
import { analyseEvent, MIN_MARKET_BOOKS, type AnalysisResult, type EventInput, type Quote } from "./selection";
import { findValueBet } from "./value-bets";
import { computeCoverage, type SourceAttempt } from "./coverage";
import { collectStats, type ProviderTally, type TargetEvent } from "./stats-chain";
import { flashscoreMarket, flashscoreResult, lineupStatus } from "../providers/flashscore";
import { consensusKey, type MarketConsensus } from "../providers/flashscore-odds";
import { deadlineHit } from "../lib/deadline";

/**
 * The daily analysis run:
 *   calendar → odds → stats → squads → prefilter → analysis → quality →
 *   coupons → validation → publish → narratives
 * Every step is timed and recorded on the run row, so the dashboard can show
 * exactly what happened and why a day produced zero coupons.
 */

export type Trigger = "manual" | "schedule" | "backfill" | "cli" | "recheck";

export class RunBusyError extends Error {
  constructor() {
    super("Analiza jest już w toku. Poczekaj na jej zakończenie.");
  }
}

const STALE_RUN_MIN = 20;

declare global {
  var __edgeRunLock: boolean | undefined;
  var __edgeRunProgress: RunProgress | undefined;
  /** Called with each step's label as the run reaches it (the analysis job stores it for the UI). */
  var __edgeStepHook: ((label: string) => void) | undefined;
}

export interface RunProgress {
  slateDate: string;
  step: string;
  startedAt: string;
}

/** The step the analysis running in this process is on, for the UI's progress line. */
export function runProgress(): RunProgress | null {
  return globalThis.__edgeRunProgress ?? null;
}

export function eventIdFor(e: Pick<NormalizedEvent, "source" | "sport" | "sourceEventId">) {
  return `${e.source}:${e.sport}:${e.sourceEventId}`;
}

async function pMap<T, R>(items: T[], limit: number, fn: (x: T, i: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

function chunk<T>(xs: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
}

class Steps {
  list: RunStep[] = [];
  async run<T>(key: string, label: string, fn: () => Promise<{ value: T; status?: RunStep["status"]; detail: string }>): Promise<T> {
    const started = Date.now();
    if (globalThis.__edgeRunProgress) globalThis.__edgeRunProgress = { ...globalThis.__edgeRunProgress, step: label };
    globalThis.__edgeStepHook?.(label);
    try {
      const r = await fn();
      this.list.push({ key, label, status: r.status ?? "ok", startedAt: new Date(started).toISOString(), ms: Date.now() - started, detail: r.detail });
      return r.value;
    } catch (e) {
      this.list.push({ key, label, status: "error", startedAt: new Date(started).toISOString(), ms: Date.now() - started, detail: e instanceof Error ? e.message : String(e) });
      throw e;
    }
  }
  skip(key: string, label: string, detail: string) {
    this.list.push({ key, label, status: "skipped", startedAt: new Date().toISOString(), ms: 0, detail });
  }
}

/** Freshest quote per (bookmaker, market, selection, line) across sources. */
function freshest(quotes: OddsQuoteInput[]): Quote[] {
  const m = new Map<string, OddsQuoteInput>();
  for (const q of quotes) {
    const k = `${q.bookmaker}|${q.market}|${q.selection}|${q.line ?? ""}`;
    const cur = m.get(k);
    if (!cur || new Date(q.lastUpdate) > new Date(cur.lastUpdate)) m.set(k, q);
  }
  return [...m.values()];
}

/**
 * Cross-source identity for odds. Same source → exact id. Otherwise an existing
 * mapping, else the central matcher (time + both participants + markers +
 * ambiguity check). Home/away are never swapped for odds: a reversed fixture
 * would invert the selections.
 */
function matchOddsEvent(
  oe: OddsEvent,
  events: Array<{ id: string; sport: string; source: string; sourceEventId: string; homeName: string; awayName: string; startTime: string; competitionName: string; country: string | null }>,
  known: Map<string, string>,
): { eventId: string; score: number; evidence: unknown } | null {
  const exact = events.find((e) => e.source === oe.source && e.sourceEventId === oe.sourceEventId);
  if (exact) return { eventId: exact.id, score: 1, evidence: { exact: true } };
  const mapped = known.get(`${oe.source}|${oe.sourceEventId}`);
  if (mapped) return { eventId: mapped, score: 1, evidence: { known: true } };
  const pool = events
    .filter((e) => e.sport === oe.sport)
    .map((e) => ({ id: e.id, home: e.homeName, away: e.awayName, startTime: e.startTime, competition: e.competitionName, country: e.country }));
  const dec = matchEvent({ home: oe.home, away: oe.away, startTime: oe.startTime, competition: oe.league, individual: ["tennis", "table_tennis", "badminton"].includes(oe.sport) }, pool);
  if (dec.status !== "matched" || dec.evidence.swapped) return null;
  return { eventId: dec.candidate.id, score: dec.confidence, evidence: dec.evidence };
}

function tally(source: string, name: string): ProviderTally {
  return { source, name, sports: new Set(), competitions: new Set(), listed: 0, matched: 0, ambiguous: 0, notFound: 0, noData: 0, errors: 0, rateLimited: 0, lastError: null, ms: 0 };
}

export interface RunOutcome {
  runId: number;
  status: "ok" | "warn" | "error";
  counts: RunCounts;
  steps: RunStep[];
  /** Warm-up passes only: false when the pass ran out of time before every source was fetched. */
  warmComplete?: boolean;
}

interface RunOpts {
  trigger: Trigger;
  asOf?: Date;
  slateDate?: string;
  settings?: Settings;
  narratives?: boolean;
  /**
   * Warm-up pass: fetch the calendar, odds and statistics into the caches and stop —
   * no run row, no analyses, no coupons. Lets a serverless deployment spread one
   * day's downloads over several short invocations before the real run.
   */
  warmOnly?: boolean;
}

export async function runAnalysis(opts: RunOpts = { trigger: "manual" }): Promise<RunOutcome> {
  if (globalThis.__edgeRunLock) throw new RunBusyError();
  globalThis.__edgeRunLock = true;
  globalThis.__edgeRunProgress = { slateDate: opts.slateDate ?? warsawDate(opts.asOf ?? new Date()), step: "Start", startedAt: new Date().toISOString() };
  try {
    return await runLocked(opts);
  } finally {
    globalThis.__edgeRunLock = false;
    globalThis.__edgeRunProgress = undefined;
  }
}

async function runLocked(opts: RunOpts): Promise<RunOutcome> {
  const warm = Boolean(opts.warmOnly);
  const db = await getDb();
  const asOf = opts.asOf ?? new Date();
  const slateDate = opts.slateDate ?? warsawDate(asOf);
  const settings = opts.settings ?? (await loadSettings());
  const providers = activeProviders();
  const isDemo = providers.mode === "DEMO";

  // A run row stuck in "running" (crashed process) is closed; a live one blocks.
  const staleBefore = new Date(Date.now() - STALE_RUN_MIN * 60000).toISOString();
  await db
    .update(schema.analysisRuns)
    .set({ status: "error", error: "Przerwana (brak zakończenia)", finishedAt: new Date().toISOString() })
    .where(and(eq(schema.analysisRuns.status, "running"), lt(schema.analysisRuns.startedAt, staleBefore)));
  const running = await db.select({ id: schema.analysisRuns.id }).from(schema.analysisRuns).where(eq(schema.analysisRuns.status, "running"));
  if (running.length) throw new RunBusyError();

  const [run] = warm
    ? [{ id: 0 }]
    : await db
        .insert(schema.analysisRuns)
        .values({
          slateDate,
          mode: providers.mode,
          trigger: opts.trigger,
          status: "running",
          asOf: asOf.toISOString(),
          startedAt: new Date().toISOString(),
          steps: [],
          settings,
        })
        .returning({ id: schema.analysisRuns.id });
  const runId = run.id;
  const steps = new Steps();
  const counts: RunCounts = { fetched: 0, analysed: 0, rejected: 0, qualified: 0, high: 0, moderate: 0, low: 0, coupons: 0, couponsNew: 0 };
  let warn = false;
  const providerLog: Array<{ role: "calendar" | "odds" | "stats"; t: ProviderTally; requests?: number; cacheHits?: number }> = [];
  const flushProviders = async () => {
    if (!providerLog.length || warm) return;
    const now = new Date().toISOString();
    await db
      .insert(schema.providerRuns)
      .values(
        providerLog.map(({ role, t, requests, cacheHits }) => ({
          runId,
          source: t.source,
          role,
          status: t.errors || t.rateLimited ? (t.listed || t.matched ? "warn" : "error") : "ok",
          sports: [...t.sports],
          competitions: [...t.competitions].slice(0, 400),
          eventsFetched: t.listed,
          matched: t.matched,
          ambiguous: t.ambiguous,
          notFound: t.notFound,
          noData: t.noData,
          errors: t.errors,
          rateLimited: t.rateLimited,
          requests: requests ?? 0,
          cacheHits: cacheHits ?? 0,
          lastError: t.lastError,
          ms: t.ms,
          finishedAt: now,
        })),
      )
      .catch((e) => logger.warn("provider log failed", { error: String(e) }));
    providerLog.length = 0;
  };

  try {
    // ───────── 1. Calendar ─────────
    const calendar = await steps.run("calendar", "Terminarz", async () => {
      const all: NormalizedEvent[] = [];
      const errors: string[] = [];
      for (const p of providers.calendar) {
        const t = tally(p.info.id, p.info.name);
        const started = Date.now();
        try {
          const got = await p.fetchEvents(slateDate, settings.enabledSports, asOf);
          all.push(...got);
          for (const e of got) {
            if (warsawDate(e.startTime) !== slateDate) continue;
            t.listed++;
            t.sports.add(e.sport);
            t.competitions.add(e.competition.name);
          }
        } catch (e) {
          errors.push(`${p.info.name}: ${e instanceof Error ? e.message : e}`);
          t.errors++;
          t.lastError = e instanceof Error ? e.message : String(e);
        }
        t.ms = Date.now() - started;
        if (!isDemo) providerLog.push({ role: "calendar", t });
      }
      const inSlate = all.filter((e) => warsawDate(e.startTime) === slateDate);
      if (!inSlate.length && errors.length) throw new Error(errors.join("; "));
      if (errors.length) warn = true;
      return {
        value: inSlate,
        status: errors.length ? "warn" : "ok",
        detail: `${inSlate.length} wydarzeń z ${providers.calendar.map((p) => p.info.name).join(", ")}${errors.length ? ` · błędy: ${errors.join("; ")}` : ""}`,
      };
    });

    const fetchedAt = asOf.toISOString();
    const rows = calendar.map((e) => ({
      id: eventIdFor(e),
      slateDate,
      sport: e.sport,
      competitionId: e.competition.id,
      competitionName: e.competition.name,
      country: e.competition.country,
      tier: e.competition.tier,
      isFriendly: e.competition.isFriendly,
      homeId: e.home.id,
      homeName: e.home.name,
      awayId: e.away.id,
      awayName: e.away.name,
      startTime: new Date(e.startTime).toISOString(),
      status: e.status,
      source: e.source,
      sourceEventId: e.sourceEventId,
      isDemo,
      details: e.details ?? null,
      fetchedAt,
    }));
    for (const part of chunk(rows, 200)) {
      await db
        .insert(schema.events)
        .values(part)
        .onConflictDoUpdate({
          target: schema.events.id,
          set: {
            status: sql`excluded.status`,
            startTime: sql`excluded.start_time`,
            homeName: sql`excluded.home_name`,
            awayName: sql`excluded.away_name`,
            details: sql`excluded.details`,
            fetchedAt: sql`excluded.fetched_at`,
          },
        });
    }
    counts.fetched = rows.length;

    // ───────── 2. Odds ─────────
    const quotesByEvent = await steps.run("odds", "Kursy bukmacherów", async () => {
      const byEvent = new Map<string, OddsQuoteInput[]>();
      const errors: string[] = [];
      const mappings = await db.select().from(schema.eventMappings);
      const known = new Map(mappings.map((m) => [`${m.source}|${m.externalId}`, m.eventId]));
      const newMappings: Array<typeof schema.eventMappings.$inferInsert> = [];
      const quoteRows: Array<typeof schema.oddsQuotes.$inferInsert> = [];
      let unmatched = 0;
      for (const p of providers.odds) {
        let list: OddsEvent[] = [];
        const t = tally(p.info.id, p.info.name);
        const started = Date.now();
        try {
          list = await p.fetchOdds(slateDate, settings.enabledSports, asOf);
        } catch (e) {
          errors.push(`${p.info.name}: ${e instanceof Error ? e.message : e}`);
          t.errors++;
          t.lastError = e instanceof Error ? e.message : String(e);
          t.ms = Date.now() - started;
          if (!isDemo) providerLog.push({ role: "odds", t });
          continue;
        }
        t.ms = Date.now() - started;
        t.listed = list.length;
        for (const oe of list) {
          t.sports.add(oe.sport);
          if (oe.league) t.competitions.add(oe.league);
        }
        if (!isDemo) providerLog.push({ role: "odds", t });
        for (const oe of list) {
          const m = matchOddsEvent(oe, rows, known);
          if (!m) {
            unmatched++;
            t.notFound++;
            continue;
          }
          t.matched++;
          if (oe.source !== rows.find((r) => r.id === m.eventId)?.source && !known.has(`${oe.source}|${oe.sourceEventId}`)) {
            known.set(`${oe.source}|${oe.sourceEventId}`, m.eventId);
            newMappings.push({ source: oe.source, externalId: oe.sourceEventId, eventId: m.eventId, matchScore: m.score, kind: "odds", evidence: m.evidence });
          }
          const arr = byEvent.get(m.eventId) ?? [];
          arr.push(...oe.quotes);
          byEvent.set(m.eventId, arr);
          for (const q of oe.quotes) {
            quoteRows.push({
              eventId: m.eventId,
              bookmaker: q.bookmaker,
              market: q.market,
              selection: q.selection,
              line: q.line,
              price: q.price,
              available: q.available,
              lastUpdate: q.lastUpdate,
              fetchedAt,
              source: oe.source,
              sourceEventId: oe.sourceEventId,
            });
          }
        }
      }
      if (newMappings.length) {
        for (const part of chunk(newMappings, 200)) await db.insert(schema.eventMappings).values(part).onConflictDoNothing();
      }
      if (!warm) for (const part of chunk(quoteRows, 1000)) await db.insert(schema.oddsQuotes).values(part);
      if (errors.length) warn = true;
      if (!byEvent.size && errors.length) throw new Error(errors.join("; "));
      return {
        value: byEvent,
        status: errors.length ? "warn" : "ok",
        detail: `${quoteRows.length} notowań dla ${byEvent.size} wydarzeń${unmatched ? ` · ${unmatched} niedopasowanych` : ""}${errors.length ? ` · błędy: ${errors.join("; ")}` : ""}`,
      };
    });

    const quotesFor = (id: string) => freshest(quotesByEvent.get(id) ?? []);
    const shortSettings = settings.shortEnabled ? shortProfile(settings) : null;
    const quotedIn = (id: string, lo: number, hi: number) =>
      quotesFor(id).some((q) => q.available && settings.enabledBookmakers.includes(q.bookmaker) && q.price >= lo - 1e-9 && q.price <= hi + 1e-9);
    const inStandard = (id: string) => quotedIn(id, settings.legOddsMin, settings.legOddsMax);
    const inShort = (id: string) => (shortSettings ? quotedIn(id, shortSettings.legOddsMin, shortSettings.legOddsMax) : false);
    const inRange = (id: string) => inStandard(id) || inShort(id);

    // ───────── 3. Stats & 4. squads ─────────
    // Standard-window events first, so the short profile never takes a statistics slot from them.
    const candidates = rows
      .filter((r) => r.status === "scheduled" && (new Date(r.startTime).getTime() - asOf.getTime()) / 60000 >= settings.minMinutesToStart && !r.isFriendly && inRange(r.id))
      .sort((a, b) => Number(inStandard(b.id)) - Number(inStandard(a.id)) || a.startTime.localeCompare(b.startTime));
    const dossierTargets = isDemo ? candidates : candidates.slice(0, env.dossierCap);

    const attemptsByEvent = new Map<string, SourceAttempt[]>();
    const fsLinks = new Map<string, { id: string; swapped: boolean }>();
    const dossiers = await steps.run("stats", "Statystyki i kontekst", async () => {
      const out = new Map<string, EventDossier>();
      let failed = 0;
      const byId = new Map(calendar.map((e) => [eventIdFor(e), e]));
      if (!isDemo) {
        // LIVE: fallback chain across every configured statistics source.
        const targets: TargetEvent[] = dossierTargets.map((r) => ({
          id: r.id,
          source: r.source,
          sourceEventId: r.sourceEventId,
          sport: r.sport as Sport,
          home: r.homeName,
          away: r.awayName,
          startTime: r.startTime,
          competition: r.competitionName,
          country: r.country,
          normalized: byId.get(r.id)!,
        }));
        const res = await collectStats(targets, slateDate, asOf);
        for (const [k, v] of res.dossiers) out.set(k, v);
        for (const [k, v] of res.attempts) attemptsByEvent.set(k, v);
        for (const t of res.tallies) providerLog.push({ role: "stats", t, ...(t.source === "flashscore" ? { requests: res.counters.requests, cacheHits: res.counters.cacheHits } : {}) });
        for (const l of res.links) if (l.source === "flashscore") fsLinks.set(l.eventId, { id: l.externalId, swapped: Boolean((l.evidence as { swapped?: boolean } | null)?.swapped) });
        const linkRows = res.links.map((l) => ({ source: l.source, externalId: l.externalId, eventId: l.eventId, matchScore: l.confidence, kind: "stats", evidence: l.evidence }));
        for (const part of chunk(linkRows, 200)) {
          await db
            .insert(schema.eventMappings)
            .values(part)
            .onConflictDoUpdate({ target: [schema.eventMappings.source, schema.eventMappings.externalId], set: { eventId: sql`excluded.event_id`, matchScore: sql`excluded.match_score`, evidence: sql`excluded.evidence`, kind: sql`excluded.kind` } });
        }
        const dRows = [...out.entries()].map(([eventId, d]) => ({ eventId, sport: d.sport, data: d, sources: d.sources, fetchedAt: d.fetchedAt }));
        for (const part of chunk(dRows, 100)) {
          await db
            .insert(schema.dossiers)
            .values(part)
            .onConflictDoUpdate({ target: schema.dossiers.eventId, set: { data: sql`excluded.data`, sources: sql`excluded.sources`, fetchedAt: sql`excluded.fetched_at` } });
        }
        const all = [...res.attempts.values()].flat();
        const n = (o: SourceAttempt["outcome"]) => all.filter((a) => a.outcome === o).length;
        const errs = n("error") + n("rate_limited");
        if (errs) warn = true;
        const skipped = candidates.length - dossierTargets.length;
        return {
          value: out,
          status: errs ? "warn" : "ok",
          detail: `Dossier dla ${out.size} z ${dossierTargets.length} kandydatów · dopasowano ${n("matched") + n("same_source")}, niejednoznaczne ${n("ambiguous")}, nie znaleziono ${n("not_found")}, bez danych ${n("no_data")}${errs ? `, błędy ${errs}` : ""} · zapytania Flashscore ${res.counters.requests} (cache ${res.counters.cacheHits})${skipped ? ` · ${skipped} pominiętych (limit)` : ""}`,
        };
      }
      await pMap(dossierTargets, 16, async (r) => {
        const ev = byId.get(r.id)!;
        const p = providers.stats.find((s) => s.info.id === r.source && s.info.sports.includes(r.sport as Sport));
        if (!p) return;
        try {
          const d = await p.fetchDossier({ ...ev, id: r.id }, asOf);
          if (d) out.set(r.id, d);
        } catch (e) {
          failed++;
          logger.warn("dossier failed", { event: r.id, error: e instanceof Error ? e.message : String(e) });
        }
      });
      const dRows = [...out.entries()].map(([eventId, d]) => ({ eventId, sport: d.sport, data: d, sources: d.sources, fetchedAt: d.fetchedAt }));
      for (const part of chunk(dRows, 100)) {
        await db
          .insert(schema.dossiers)
          .values(part)
          .onConflictDoUpdate({ target: schema.dossiers.eventId, set: { data: sql`excluded.data`, sources: sql`excluded.sources`, fetchedAt: sql`excluded.fetched_at` } });
      }
      const skipped = candidates.length - dossierTargets.length;
      if (failed) warn = true;
      return {
        value: out,
        status: failed ? "warn" : "ok",
        detail: `Dossier dla ${out.size} z ${candidates.length} kandydatów (kurs w przedziale)${skipped ? ` · ${skipped} pominiętych (limit zapytań)` : ""}${failed ? ` · ${failed} błędów` : ""}`,
      };
    });

    if (warm) return { runId: 0, status: "ok", counts, steps: steps.list, warmComplete: !deadlineHit() };

    await steps.run("squads", "Składy i absencje", async () => {
      let confirmed = 0;
      let predicted = 0;
      let unknown = 0;
      let noInjuryInfo = 0;
      for (const d of dossiers.values()) {
        if (d.lineups.status === "confirmed") confirmed++;
        else if (d.lineups.status === "predicted") predicted++;
        else unknown++;
        if (d.home.absences === null || d.away.absences === null) noInjuryInfo++;
      }
      return {
        value: null,
        status: "ok",
        detail: `Składy: ${confirmed} potwierdzonych, ${predicted} przewidywanych, ${unknown} nieznanych · ${noInjuryInfo} wydarzeń bez potwierdzonych informacji o kontuzjach`,
      };
    });

    // ───────── 5–7. Prefilter → analysis → quality ─────────
    const inputOf = (r: (typeof rows)[number]): EventInput => ({
      id: r.id,
      sport: r.sport as Sport,
      homeName: r.homeName,
      awayName: r.awayName,
      competitionId: r.competitionId,
      competitionName: r.competitionName,
      tier: r.tier,
      isFriendly: r.isFriendly,
      startTime: r.startTime,
      status: r.status,
    });

    // Second opinion on price: what the other Polish bookmakers think of every event
    // the model can price. Without it no pick is HIGH, so a failure means fewer
    // coupons, never unchecked ones.
    const marketByEvent = new Map<string, MarketConsensus | null>();
    if (isDemo || !env.flashscore) {
      steps.skip("market", "Kursy innych bukmacherów", isDemo ? "Tryb DEMO — kilku bukmacherów w danych" : "Flashscore wyłączony — kursów nie da się potwierdzić");
    } else {
      await steps.run("market", "Kursy innych bukmacherów", async () => {
        const targets = rows.filter((r) => dossiers.has(r.id) && fsLinks.has(r.id));
        let failed = 0;
        let lastError = "";
        await pMap(targets, 6, async (r) => {
          const l = fsLinks.get(r.id)!;
          try {
            marketByEvent.set(r.id, await flashscoreMarket(r.sport as Sport, l.id, l.swapped));
          } catch (e) {
            failed++;
            lastError = e instanceof Error ? e.message : String(e);
            marketByEvent.set(r.id, null);
          }
        });
        if (failed) warn = true;
        const priced = [...marketByEvent.values()].filter((m) => m && m.size).length;
        return {
          value: null,
          status: failed ? "warn" : "ok",
          detail: `Porównanie kursów dla ${priced} z ${targets.length} wydarzeń${failed ? ` · ${failed} błędów (${lastError})` : ""}`,
        };
      });
    }

    // Prices above the others' fair price: a trial without stakes, apart from coupons and their statistics.
    if (marketByEvent.size) {
      await steps.run("value", "Zawyżone kursy", async () => {
        const found = rows.flatMap((r) => {
          if (r.status !== "scheduled" || (new Date(r.startTime).getTime() - asOf.getTime()) / 60000 < settings.minMinutesToStart) return [];
          const b = findValueBet(quotesFor(r.id), marketByEvent.get(r.id), { asOf, maxAgeMinutes: settings.maxOddsAgeMinutes, bookmakers: settings.enabledBookmakers });
          return b ? [{ slateDate, runId, eventId: r.id, market: b.market, selection: b.selection, line: b.line, bookmaker: b.bookmaker, price: b.price, fairProb: b.fairProb, books: b.books, startTime: r.startTime, foundAt: asOf.toISOString() }] : [];
        });
        // The first find stands: a later run never swaps it for a better-looking one.
        const added = found.length ? await db.insert(schema.valueBets).values(found).onConflictDoNothing().returning({ id: schema.valueBets.id }) : [];
        return { value: null, status: "ok" as const, detail: `${found.length} kursów powyżej uczciwego · ${added.length} nowych w próbie na sucho` };
      });
    }

    const results = new Map<string, AnalysisResult>();
    for (const r of rows) {
      const input = inputOf(r);
      const market = marketByEvent.get(r.id);
      const attempts = attemptsByEvent.get(r.id);
      const d = dossiers.get(r.id) ?? null;
      // Coverage only for events whose statistics were actually requested.
      const pre = attempts ? computeCoverage({ sport: r.sport as Sport, calendarSource: r.source, quotes: quotesFor(r.id), inRange: inRange(r.id), dossier: d, attempts, modelTier: null }) : null;
      const linkInfo = pre ? { matchingError: pre.status === "MATCHING_ERROR", summary: pre.reasons.join(" ") } : undefined;
      let a = analyseEvent(input, d, quotesFor(r.id), settings, asOf, linkInfo, market);
      // Short coupons: an event that is not HIGH in the standard window is analysed
      // again in the short window. One analysis is kept per event — the short one
      // when it qualifies, or when the standard window had no price at all.
      if (shortSettings && a.confidence !== "HIGH") {
        const b = analyseEvent(input, d, quotesFor(r.id), shortSettings, asOf, linkInfo, market);
        const noStandardPrice = a.stage === "prefilter" && a.rejectionCodes.includes("NO_ODDS_IN_RANGE") && b.stage !== "prefilter";
        if (b.confidence === "HIGH" || noStandardPrice) {
          b.detail.window = "short";
          a = b;
        }
      }
      if (attempts) {
        a.detail.coverage = computeCoverage({ sport: r.sport as Sport, calendarSource: r.source, quotes: quotesFor(r.id), inRange: inRange(r.id), dossier: d, attempts, modelTier: a.detail.modelTier ?? null });
      }
      results.set(r.id, a);
    }
    const all = [...results.values()];
    const byStage = (s: string) => all.filter((a) => a.stage === s && a.confidence === "REJECTED").length;
    counts.analysed = all.filter((a) => a.stage !== "prefilter").length;
    counts.rejected = all.filter((a) => a.confidence === "REJECTED").length;
    counts.high = all.filter((a) => a.confidence === "HIGH").length;
    counts.moderate = all.filter((a) => a.confidence === "MODERATE").length;
    counts.low = all.filter((a) => a.confidence === "LOW").length;
    counts.qualified = counts.high;
    steps.list.push(
      { key: "prefilter", label: "Prefiltr", status: "ok", startedAt: new Date().toISOString(), ms: 0, detail: `Odrzucono ${byStage("prefilter")} z ${all.length} (kurs poza przedziałem, czas, towarzyskie, nieaktualne kursy, brak danych)` },
      { key: "analysis", label: "Analiza i ryzyko", status: "ok", startedAt: new Date().toISOString(), ms: 0, detail: `Przeanalizowano ${counts.analysed} · odrzucono na etapie ryzyka ${byStage("risk")}` },
      { key: "quality", label: "Ocena jakości", status: "ok", startedAt: new Date().toISOString(), ms: 0, detail: `HIGH ${counts.high} · MODERATE ${counts.moderate} · LOW ${counts.low}` },
    );

    const analysisRows = rows.map((r) => {
      const a = results.get(r.id)!;
      return {
        runId,
        eventId: r.id,
        stage: a.stage,
        confidence: a.confidence,
        rejectionCodes: a.rejectionCodes,
        dataQuality: a.dataQuality,
        market: a.pick?.market ?? null,
        selection: a.pick?.selection ?? null,
        line: a.pick?.line ?? null,
        bookmaker: a.pick?.bookmaker ?? null,
        price: a.pick?.price ?? null,
        modelProb: a.modelProb,
        marketProb: a.marketProb,
        blendedProb: a.blendedProb,
        ev: a.ev,
        detail: a.detail,
        narrative: a.pick && a.confidence !== "REJECTED" ? templateNarrative(buildFactSheet(a, r as never)) : null,
        narrativeSource: a.pick && a.confidence !== "REJECTED" ? "template" : null,
      };
    });
    const analysisIds = new Map<string, number>();
    for (const part of chunk(analysisRows, 150)) {
      const ins = await db.insert(schema.analyses).values(part).returning({ id: schema.analyses.id, eventId: schema.analyses.eventId });
      for (const x of ins) analysisIds.set(x.eventId, x.id);
    }

    // ───────── 8. Coupons ─────────
    const existingPicks = await db.select({ eventId: schema.picks.eventId }).from(schema.picks).where(eq(schema.picks.slateDate, slateDate));
    const locked = new Set(existingPicks.map((p) => p.eventId));
    const existingCoupons = await db
      .select({ number: schema.coupons.number, kind: schema.coupons.kind })
      .from(schema.coupons)
      .where(eq(schema.coupons.slateDate, slateDate))
      .orderBy(desc(schema.coupons.number));
    const existingOf = (k: CouponKind) => existingCoupons.filter((c) => c.kind === k).length;
    const maxNew = Math.max(0, settings.maxCoupons - existingOf("standard"));
    const rowById = new Map(rows.map((r) => [r.id, r]));

    const poolFor = (s: typeof settings, window: "short" | undefined): LegCandidate[] => {
      const out: LegCandidate[] = [];
      for (const [id, a] of results) {
        if (!a.pick || a.confidence !== "HIGH" || locked.has(id)) continue;
        // The short pool may also take what the AKO coupons left over, if its price fits.
        if (!window && a.detail.window) continue;
        const offers = a.detail.offers.filter((o) => o.price >= s.legOddsMin - 1e-9 && o.price <= s.legOddsMax + 1e-9);
        if (!offers.length) continue;
        const r = rowById.get(id)!;
        out.push({
          analysisId: analysisIds.get(id)!,
          eventId: id,
          sport: r.sport as Sport,
          competitionId: r.competitionId,
          homeId: r.homeId,
          awayId: r.awayId,
          label: `${r.homeName} – ${r.awayName}`,
          startTime: r.startTime,
          market: a.pick.market,
          selection: a.pick.selection,
          line: a.pick.line,
          blendedProb: a.blendedProb ?? 0,
          modelProb: a.modelProb ?? 0,
          ev: a.ev ?? 0,
          confidence: a.confidence,
          offers,
        });
      }
      return out;
    };
    const pool = poolFor(settings, undefined);

    const built = await steps.run("coupons", "Generator AKO", async () => {
      if (maxNew === 0) return { value: { coupons: [] as BuiltCoupon[], notes: [`Osiągnięto dzienny limit ${settings.maxCoupons} kuponów.`] }, status: "skipped" as const, detail: `Limit ${settings.maxCoupons} kuponów na dzień już wykorzystany` };
      const b = buildCoupons(pool, locked, settings, maxNew, asOf);
      return {
        value: b,
        detail: b.coupons.length
          ? `Zbudowano ${b.coupons.length} kandydatów z puli ${pool.length} typów HIGH`
          : `Brak kuponu: ${b.notes.join(" ") || "żadna kombinacja nie spełnia reguł"}`,
      };
    });

    // ───────── 9. Validation ─────────
    const validated = await steps.run("validation", "Walidacja przed publikacją", async () => {
      const out: Array<{ coupon: BuiltCoupon; checks: CheckResult[] }> = [];
      for (const c of built.coupons) {
        const checks = validateCoupon(c, built.coupons, locked, settings, slateDate, (iso) => warsawDate(iso), asOf);
        out.push({ coupon: c, checks });
      }
      const failed = out.filter((x) => x.checks.some((c) => !c.ok));
      return {
        value: out,
        status: failed.length ? "warn" : built.coupons.length ? "ok" : "skipped",
        detail: built.coupons.length
          ? `${out.length - failed.length}/${out.length} kuponów przeszło wszystkie testy${failed.length ? ` · odrzucone: ${failed.map((f) => f.checks.filter((c) => !c.ok).map((c) => c.label).join(", ")).join(" | ")}` : ""}`
          : "Brak kuponów do walidacji",
      };
    });

    // ───────── 10. Publish ─────────
    const published = await steps.run("publish", "Publikacja", async () => {
      let number = existingCoupons[0]?.number ?? 0;
      const pub: Array<{ couponId: number; coupon: BuiltCoupon }> = [];
      const errors: string[] = [];
      for (const { coupon, checks } of validated) {
        if (checks.some((c) => !c.ok)) continue;
        number++;
        try {
          const couponId = await publishCoupon(db, { coupon, checks, notes: built.notes, number, slateDate, runId, mode: providers.mode, asOf, rowById, kind: "standard" });
          pub.push({ couponId, coupon });
          for (const l of coupon.legs) locked.add(l.eventId);
        } catch (e) {
          number--;
          errors.push(e instanceof Error ? e.message : String(e));
        }
      }
      if (errors.length) warn = true;
      return {
        value: pub,
        status: errors.length ? "warn" : pub.length ? "ok" : "skipped",
        detail: pub.length ? `Opublikowano ${pub.length} kupon(y): ${pub.map((p) => `kurs ${p.coupon.totalOdds.toFixed(2).replace(".", ",")}`).join(", ")}` : errors.length ? errors.join("; ") : "Nic do publikacji — brak rekomendacji spełniających kryteria",
      };
    });
    // ───────── 10b. Short coupons (2–3 legs, higher prices) ─────────
    // Built after the standard ones, from the HIGH events those left unused,
    // with the same builder and the same pre-publication checks.
    const shortPublished: Array<{ couponId: number; coupon: BuiltCoupon }> = [];
    if (!shortSettings) {
      steps.skip("coupons-short", "Kupony krótkie", "Wyłączone w ustawieniach");
    } else {
      const maxShort = Math.max(0, shortSettings.maxCoupons - existingOf("short"));
      const shortPool = poolFor(shortSettings, "short");
      await steps.run("coupons-short", "Kupony krótkie (2–3 zdarzenia)", async () => {
        if (maxShort === 0) return { value: null, status: "skipped" as const, detail: `Limit ${shortSettings.maxCoupons} krótkich kuponów na dzień już wykorzystany` };
        const b = buildCoupons(shortPool, locked, shortSettings, maxShort, asOf);
        let number = (existingCoupons[0]?.number ?? 0) + published.length;
        const rejected: string[] = [];
        const errors: string[] = [];
        for (const c of b.coupons) {
          const checks = validateCoupon(c, b.coupons, locked, shortSettings, slateDate, (iso) => warsawDate(iso), asOf);
          const failed = checks.filter((k) => !k.ok);
          if (failed.length) {
            rejected.push(failed.map((k) => k.label).join(", "));
            continue;
          }
          number++;
          try {
            const couponId = await publishCoupon(db, { coupon: c, checks, notes: b.notes, number, slateDate, runId, mode: providers.mode, asOf, rowById, kind: "short" });
            shortPublished.push({ couponId, coupon: c });
            for (const l of c.legs) locked.add(l.eventId);
          } catch (e) {
            number--;
            errors.push(e instanceof Error ? e.message : String(e));
          }
        }
        if (errors.length) warn = true;
        const range = `${shortSettings.legOddsMin.toFixed(2).replace(".", ",")}–${shortSettings.legOddsMax.toFixed(2).replace(".", ",")}`;
        return {
          value: null,
          status: errors.length || rejected.length ? ("warn" as const) : shortPublished.length ? ("ok" as const) : ("skipped" as const),
          detail: shortPublished.length
            ? `Opublikowano ${shortPublished.length} z puli ${shortPool.length} typów HIGH w przedziale ${range}: ${shortPublished.map((p) => `kurs ${p.coupon.totalOdds.toFixed(2).replace(".", ",")}`).join(", ")}${rejected.length ? ` · odrzucone w walidacji: ${rejected.join(" | ")}` : ""}`
            : `Brak krótkiego kuponu (pula ${shortPool.length} typów HIGH w przedziale ${range}): ${[...b.notes, ...rejected.map((r) => `walidacja: ${r}`), ...errors].join(" ") || "żadna kombinacja nie spełnia reguł"}`,
        };
      });
    }
    published.push(...shortPublished);

    counts.couponsNew = published.length;
    counts.coupons = existingCoupons.length + published.length;

    const pickedAnalysisIds = published.flatMap((p) => p.coupon.legs.map((l) => l.analysisId));
    if (pickedAnalysisIds.length) {
      await db.update(schema.analyses).set({ stage: "selected" }).where(inArray(schema.analyses.id, pickedAnalysisIds));
    }

    // ───────── 11. Narratives ─────────
    const useClaude = opts.narratives !== false && settings.narrative === "auto" && claudeAvailable() && opts.trigger !== "backfill";
    if (!pickedAnalysisIds.length) {
      steps.skip("narrative", "Uzasadnienia", "Brak nowych typów na kuponach");
    } else if (!useClaude) {
      steps.skip("narrative", "Uzasadnienia", claudeAvailable() ? "Tryb szablonowy (ustawienia)" : "Szablon deterministyczny — brak ANTHROPIC_API_KEY");
    } else {
      await steps.run("narrative", "Uzasadnienia (Claude)", async () => {
        const legs = published.flatMap((p) => p.coupon.legs);
        let ok = 0;
        const fails: string[] = [];
        await pMap(legs, 3, async (l) => {
          const a = results.get(l.eventId)!;
          const r = rowById.get(l.eventId)!;
          const fs = buildFactSheet(a, r as never);
          const res = await claudeNarrative(fs);
          if ("error" in res) {
            fails.push(res.error);
            return;
          }
          ok++;
          await db.update(schema.analyses).set({ narrative: res.narrative, narrativeSource: `claude:${res.model}` }).where(eq(schema.analyses.id, l.analysisId));
        });
        if (fails.length) warn = true;
        return {
          value: null,
          status: fails.length ? "warn" : "ok",
          detail: `Claude: ${ok}/${legs.length}${fails.length ? ` · szablon dla pozostałych (${[...new Set(fails)].join("; ")})` : ""}`,
        };
      });
    }

    const status = warn || steps.list.some((s) => s.status === "warn") ? "warn" : "ok";
    await db
      .update(schema.analysisRuns)
      .set({ status, counts, steps: steps.list, finishedAt: (await flushProviders(), new Date().toISOString()) })
      .where(eq(schema.analysisRuns.id, runId));
    logger.info("analysis run finished", { runId, slateDate, status, counts });
    return { runId, status, counts, steps: steps.list };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    // A warm-up pass that failed for any other reason than time leaves it to the real run to report.
    if (warm) return { runId: 0, status: "warn", counts, steps: steps.list, warmComplete: !deadlineHit() };
    logger.error("analysis run failed", { runId, error: msg });
    await db
      .update(schema.analysisRuns)
      .set({ status: "error", counts, steps: steps.list, error: msg, finishedAt: (await flushProviders(), new Date().toISOString()) })
      .where(eq(schema.analysisRuns.id, runId));
    return { runId, status: "error", counts, steps: steps.list };
  }
}

async function publishCoupon(
  db: Db,
  o: {
    coupon: BuiltCoupon;
    checks: CheckResult[];
    notes: string[];
    number: number;
    slateDate: string;
    runId: number;
    mode: string;
    asOf: Date;
    rowById: Map<string, { sport: string; homeName: string; awayName: string }>;
    kind: CouponKind;
  },
): Promise<number> {
  const { coupon } = o;
  const sports = [...new Set(coupon.legs.map((l) => l.sport))];
  const summary = `${o.kind === "short" ? "Krótki · " : ""}${coupon.legs.length} zdarzeń · ${sports.length} ${sports.length === 1 ? "dyscyplina" : sports.length < 5 ? "dyscypliny" : "dyscyplin"} · kurs ${coupon.totalOdds.toFixed(2).replace(".", ",")}`;
  return db.transaction(async (tx) => {
    const [c] = await tx
      .insert(schema.coupons)
      .values({
        slateDate: o.slateDate,
        number: o.number,
        runId: o.runId,
        mode: o.mode,
        bookmaker: coupon.bookmaker,
        totalOdds: roundOdds(coupon.totalOdds),
        legs: coupon.legs.length,
        combinedProb: coupon.combinedProb,
        summary,
        kind: o.kind,
        validation: { checks: o.checks, notes: o.notes },
        createdAt: o.asOf.toISOString(),
      })
      .returning({ id: schema.coupons.id });
    await tx.insert(schema.picks).values(
      coupon.legs.map((l) => ({
        couponId: c.id,
        slateDate: o.slateDate,
        eventId: l.eventId,
        analysisId: l.analysisId,
        market: l.market,
        selection: l.selection,
        line: l.line,
        bookmaker: l.bookmaker,
        price: l.price,
        modelProb: l.modelProb,
        blendedProb: l.blendedProb,
        confidence: l.confidence,
        startTime: l.startTime,
        recommendedAt: o.asOf.toISOString(),
      })),
    );
    return c.id;
  });
}

// ─────────────────────────── Settlement ───────────────────────────

/** Grades finished events. Recommendation columns are never touched (DB trigger enforces it). */
export async function settleDue(asOf = new Date()): Promise<{ checked: number; settled: number; coupons: number }> {
  const db = await getDb();
  const providers = activeProviders();
  const pending = await db
    .select({ pick: schema.picks, event: schema.events })
    .from(schema.picks)
    .innerJoin(schema.events, eq(schema.picks.eventId, schema.events.id))
    .where(and(eq(schema.picks.result, "PENDING"), lt(schema.picks.startTime, new Date(asOf.getTime() - 60 * 60000).toISOString())));

  const pendingValue = await db
    .select({ bet: schema.valueBets, event: schema.events })
    .from(schema.valueBets)
    .innerJoin(schema.events, eq(schema.valueBets.eventId, schema.events.id))
    .where(and(eq(schema.valueBets.result, "PENDING"), lt(schema.valueBets.startTime, new Date(asOf.getTime() - 60 * 60000).toISOString())));

  let settled = 0;
  type Due = { event: (typeof pending)[number]["event"]; picks: Array<(typeof pending)[number]["pick"]>; value: Array<(typeof pendingValue)[number]["bet"]> };
  const byEvent = new Map<string, Due>();
  const due = (event: Due["event"]) => {
    const d = byEvent.get(event.id) ?? { event, picks: [], value: [] };
    byEvent.set(event.id, d);
    return d;
  };
  for (const row of pending) due(row.event).picks.push(row.pick);
  for (const row of pendingValue) due(row.event).value.push(row.bet);

  // Betclic publishes no results: its events are graded from the Flashscore match they were linked to.
  const links = byEvent.size
    ? await db
        .select()
        .from(schema.eventMappings)
        .where(and(eq(schema.eventMappings.source, "flashscore"), eq(schema.eventMappings.kind, "stats"), inArray(schema.eventMappings.eventId, [...byEvent.keys()])))
    : [];

  await pMap([...byEvent.values()], 4, async (item) => {
    const ev = item.event;
    const p = providers.results.find((r) => r.info.id === ev.source);
    const link = env.flashscore ? links.find((l) => l.eventId === ev.id) : undefined;
    if (!p && !link) return;
    const normalized: NormalizedEvent & { id: string } = {
      id: ev.id,
      source: ev.source,
      sourceEventId: ev.sourceEventId,
      sport: ev.sport as Sport,
      competition: { id: ev.competitionId, name: ev.competitionName, country: ev.country, tier: ev.tier, isFriendly: ev.isFriendly },
      home: { id: ev.homeId, name: ev.homeName },
      away: { id: ev.awayId, name: ev.awayName },
      startTime: ev.startTime,
      status: ev.status as NormalizedEvent["status"],
    };
    let res;
    try {
      res = p
        ? await p.fetchResult(normalized, asOf)
        : await flashscoreResult(ev.sport as Sport, link!.externalId, Boolean((link!.evidence as { swapped?: boolean } | null)?.swapped));
    } catch (e) {
      logger.warn("result fetch failed", { event: ev.id, error: e instanceof Error ? e.message : String(e) });
      return;
    }
    if (!res) return;
    // Postponed: bookmakers void after ~48h without play; until then keep pending.
    if (res.status === "postponed" && asOf.getTime() - new Date(ev.startTime).getTime() < 48 * 3600000) return;
    if (res.status === "live" || res.status === "scheduled") return;
    await db.update(schema.events).set({ status: res.status }).where(eq(schema.events.id, ev.id));
    for (const pick of item.picks) {
      const r = settlePick(pick.market as Market, pick.selection as Selection, pick.line, res);
      if (r === "PENDING") continue;
      await db.update(schema.picks).set({ result: r, finalScore: res.label, settledAt: asOf.toISOString() }).where(eq(schema.picks.id, pick.id));
      settled++;
    }
    if (!item.value.length) return;
    // The other bookmakers' last prices before kick-off: the yardstick of the trial.
    let closing: MarketConsensus | null = null;
    if (link && res.status === "finished") {
      try {
        closing = await flashscoreMarket(ev.sport as Sport, link.externalId, Boolean((link.evidence as { swapped?: boolean } | null)?.swapped), true);
      } catch (e) {
        logger.warn("closing odds fetch failed", { event: ev.id, error: e instanceof Error ? e.message : String(e) });
        return; // still pending: tried again at the next settlement
      }
    }
    for (const b of item.value) {
      const r = settlePick(b.market as Market, b.selection as Selection, b.line, res);
      if (r === "PENDING") continue;
      const view = closing?.get(consensusKey(b.market as Market, b.selection as Selection, b.line));
      await db
        .update(schema.valueBets)
        .set({ result: r, finalScore: res.label, closingProb: view && view.books >= MIN_MARKET_BOOKS ? view.prob : null, settledAt: asOf.toISOString() })
        .where(eq(schema.valueBets.id, b.id));
      settled++;
    }
  });

  const couponsSettled = await settleCoupons(db, asOf);
  return { checked: byEvent.size, settled, coupons: couponsSettled };
}

async function settleCoupons(db: Db, asOf: Date) {
  const open = await db.select({ id: schema.coupons.id }).from(schema.coupons).where(eq(schema.coupons.status, "PENDING"));
  if (!open.length) return 0;
  const legs = await db
    .select({ couponId: schema.picks.couponId, result: schema.picks.result })
    .from(schema.picks)
    .where(inArray(schema.picks.couponId, open.map((c) => c.id)));
  let n = 0;
  for (const c of open) {
    const status = settleCoupon(legs.filter((l) => l.couponId === c.id).map((l) => l.result as never));
    if (status === "PENDING") continue;
    await db.update(schema.coupons).set({ status, settledAt: asOf.toISOString() }).where(eq(schema.coupons.id, c.id));
    n++;
  }
  return n;
}

// ─────────────────────────── Pre-start re-check ───────────────────────────

/**
 * Re-verifies price, availability and lineups shortly before kick-off. Writes
 * an audit row with alerts; the original recommendation is never modified.
 */
export async function recheckUpcoming(asOf = new Date()): Promise<{ checked: number; alerts: number }> {
  const db = await getDb();
  const settings = await loadSettings();
  const providers = activeProviders();
  const horizon = new Date(asOf.getTime() + settings.recheckMinutesBefore * 60000).toISOString();
  const rows = await db
    .select({ pick: schema.picks, event: schema.events })
    .from(schema.picks)
    .innerJoin(schema.events, eq(schema.picks.eventId, schema.events.id))
    .where(and(eq(schema.picks.result, "PENDING"), gte(schema.picks.startTime, asOf.toISOString()), lt(schema.picks.startTime, horizon)));
  if (!rows.length) return { checked: 0, alerts: 0 };

  const recent = await db
    .select({ pickId: schema.pickChecks.pickId, checkedAt: schema.pickChecks.checkedAt })
    .from(schema.pickChecks)
    .where(inArray(schema.pickChecks.pickId, rows.map((r) => r.pick.id)));
  const mappings = await db.select().from(schema.eventMappings).where(inArray(schema.eventMappings.eventId, rows.map((r) => r.event.id)));

  let alertCount = 0;
  let checked = 0;
  for (const { pick, event } of rows) {
    const last = recent.filter((c) => c.pickId === pick.id).sort((a, b) => b.checkedAt.localeCompare(a.checkedAt))[0];
    if (last && asOf.getTime() - new Date(last.checkedAt).getTime() < 20 * 60000) continue;
    checked++;
    const alerts: string[] = [];
    let priceNow: number | null = null;
    let available = false;

    for (const p of providers.odds) {
      if (!p.fetchEventOdds) continue;
      const ext = p.info.id === event.source ? event.sourceEventId : mappings.find((m) => m.source === p.info.id && m.eventId === event.id)?.externalId;
      if (!ext) continue;
      const oe = await p.fetchEventOdds(ext, asOf).catch(() => null);
      const q = oe?.quotes.find((x) => x.bookmaker === pick.bookmaker && x.market === pick.market && x.selection === pick.selection && (x.line ?? null) === (pick.line ?? null));
      if (q) {
        priceNow = q.price;
        available = q.available;
        break;
      }
    }
    const fmt = (x: number) => x.toFixed(2).replace(".", ",");
    if (priceNow == null) alerts.push("Nie można zweryfikować aktualnego kursu");
    else {
      if (!available) alerts.push("Rynek zawieszony lub niedostępny u bukmachera");
      if (priceNow < pick.price - 0.015) alerts.push(`Kurs spadł z ${fmt(pick.price)} do ${fmt(priceNow)}`);
      if (priceNow > pick.price + 0.03) alerts.push(`Kurs wzrósł z ${fmt(pick.price)} do ${fmt(priceNow)} — rynek mógł zareagować na nowe informacje`);
      // A leg priced below the AKO window comes from a short coupon; its floor is the short one.
      const floor = pick.price < settings.legOddsMin - 1e-9 ? settings.shortLegOddsMin : settings.legOddsMin;
      if (priceNow < floor) alerts.push(`Kurs poniżej progu ${fmt(floor)}`);
    }

    let lineupStatus_ = "unknown";
    const sp = providers.stats.find((s) => s.info.id === event.source);
    const fsLink = mappings.find((m) => m.source === "flashscore" && m.kind === "stats" && m.eventId === event.id);
    if (!sp && fsLink) {
      const l = await lineupStatus(fsLink.externalId, event.startTime, asOf).catch(() => null);
      if (l) {
        lineupStatus_ = l.status;
        if (l.status === "unknown") alerts.push("Składy nadal niepotwierdzone");
      }
    }
    if (sp) {
      const normalized = {
        id: event.id,
        source: event.source,
        sourceEventId: event.sourceEventId,
        sport: event.sport as Sport,
        competition: { id: event.competitionId, name: event.competitionName, country: event.country, tier: event.tier, isFriendly: event.isFriendly },
        home: { id: event.homeId, name: event.homeName },
        away: { id: event.awayId, name: event.awayName },
        startTime: event.startTime,
        status: event.status as NormalizedEvent["status"],
      };
      const d = await sp.fetchDossier(normalized, asOf).catch(() => null);
      if (d) {
        lineupStatus_ = d.lineups.status;
        if (d.lineups.status === "unknown") alerts.push("Składy nadal niepotwierdzone");
        for (const side of [d.home, d.away]) {
          for (const a of side.absences ?? []) {
            if (a.status === "out" && a.importance >= 0.3) alerts.push(`Absencja kluczowego zawodnika: ${a.player} (${a.role}) — źródło: ${a.source}`);
          }
        }
      }
    }
    if (alerts.length) alertCount++;
    await db.insert(schema.pickChecks).values({ pickId: pick.id, checkedAt: asOf.toISOString(), priceNow, available, lineupStatus: lineupStatus_, alerts });
  }
  return { checked, alerts: alertCount };
}

export function pickLabel(p: { market: string; selection: string; line: number | null }, e: { homeName: string; awayName: string; sport: string }) {
  return describePick(p.market as Market, p.selection as Selection, p.line, e.homeName, e.awayName, e.sport as Sport);
}

export type { Bookmaker };
