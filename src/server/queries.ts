import "server-only";
import { currentJob, jobActive, jobClaimable } from "./jobs";
import { and, asc, desc, eq, inArray, lte, sql } from "drizzle-orm";
import type { Bookmaker, Confidence, Market, Result, Selection, Sport } from "@/lib/domain";
import { breakdown, calibration, cumulative, sampleVerdict, summarize, wilson, type CouponOutcome, type PickOutcome } from "@/lib/performance";
import { warsawDate } from "@/lib/time";
import { getDb, schema } from "./db";
import type { RunCounts, RunStep } from "./db/schema";
import type { Narrative } from "./engine/narrative";
import type { CouponKind } from "@/lib/settings-schema";
import type { AnalysisDetail } from "./engine/selection";
import { valueTrial } from "./engine/value-bets";
import { appMode, env } from "./env";
import { EVALUATED_SOURCES, integratedSources } from "./providers/registry";
import type { EventDossier } from "./providers/types";
import { loadSettings } from "./settings";

/**
 * Read models for the UI. Everything returned here is plain JSON-safe data;
 * no secret or key ever appears in these shapes.
 */

export type RunRow = {
  id: number;
  slateDate: string;
  mode: string;
  trigger: string;
  status: string;
  asOf: string;
  startedAt: string;
  finishedAt: string | null;
  counts: RunCounts | null;
  steps: RunStep[];
  error: string | null;
};

const runCols = {
  id: schema.analysisRuns.id,
  slateDate: schema.analysisRuns.slateDate,
  mode: schema.analysisRuns.mode,
  trigger: schema.analysisRuns.trigger,
  status: schema.analysisRuns.status,
  asOf: schema.analysisRuns.asOf,
  startedAt: schema.analysisRuns.startedAt,
  finishedAt: schema.analysisRuns.finishedAt,
  counts: schema.analysisRuns.counts,
  steps: schema.analysisRuns.steps,
  error: schema.analysisRuns.error,
};

export async function latestRun(date?: string): Promise<RunRow | null> {
  const db = await getDb();
  const q = db.select(runCols).from(schema.analysisRuns);
  const rows = await (date ? q.where(and(eq(schema.analysisRuns.slateDate, date), sql`${schema.analysisRuns.status} <> 'running'`)) : q)
    .orderBy(desc(schema.analysisRuns.id))
    .limit(1);
  return (rows[0] as RunRow) ?? null;
}

export async function runningRun(): Promise<RunRow | null> {
  const db = await getDb();
  const rows = await db.select(runCols).from(schema.analysisRuns).where(eq(schema.analysisRuns.status, "running")).limit(1);
  return (rows[0] as RunRow) ?? null;
}

export async function engineStatus() {
  const [last, running, settings, job] = await Promise.all([latestRun(), runningRun(), loadSettings(), currentJob()]);
  return {
    mode: appMode(),
    today: warsawDate(),
    last,
    running: Boolean(running) || jobActive(job) || jobClaimable(job),
    analysisTime: settings.analysisTime,
    scheduler: env.scheduler,
    claude: Boolean(env.anthropicKey),
  };
}

// ─────────────────────────── Coupons ───────────────────────────

export interface LegView {
  pickId: number;
  eventId: string;
  sport: Sport;
  competition: string;
  country: string | null;
  home: string;
  away: string;
  startTime: string;
  market: Market;
  selection: Selection;
  line: number | null;
  bookmaker: Bookmaker;
  price: number;
  modelProb: number;
  blendedProb: number;
  confidence: Confidence;
  result: Result;
  finalScore: string | null;
  recommendedAt: string;
  analysis: {
    id: number;
    dataQuality: number;
    marketProb: number | null;
    ev: number | null;
    detail: AnalysisDetail;
    narrative: Narrative | null;
    narrativeSource: string | null;
  };
  checks: Array<{ checkedAt: string; priceNow: number | null; available: boolean; lineupStatus: string; alerts: string[] }>;
}

export interface CouponView {
  id: number;
  slateDate: string;
  number: number;
  kind: CouponKind;
  mode: string;
  bookmaker: Bookmaker;
  totalOdds: number;
  combinedProb: number;
  summary: string;
  status: Result;
  createdAt: string;
  settledAt: string | null;
  validation: { checks: Array<{ key: string; label: string; ok: boolean; detail: string }>; notes: string[] };
  legs: LegView[];
}

export async function couponsFor(where: { date?: string; from?: string; to?: string }): Promise<CouponView[]> {
  const db = await getDb();
  const conds = [];
  if (where.date) conds.push(eq(schema.coupons.slateDate, where.date));
  if (where.from) conds.push(sql`${schema.coupons.slateDate} >= ${where.from}`);
  if (where.to) conds.push(lte(schema.coupons.slateDate, where.to));
  const cs = await db
    .select()
    .from(schema.coupons)
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(desc(schema.coupons.slateDate), asc(schema.coupons.number));
  if (!cs.length) return [];
  const legs = await db
    .select({ pick: schema.picks, event: schema.events, analysis: schema.analyses })
    .from(schema.picks)
    .innerJoin(schema.events, eq(schema.picks.eventId, schema.events.id))
    .innerJoin(schema.analyses, eq(schema.picks.analysisId, schema.analyses.id))
    .where(inArray(schema.picks.couponId, cs.map((c) => c.id)))
    .orderBy(asc(schema.picks.startTime));
  const checks = legs.length
    ? await db
        .select()
        .from(schema.pickChecks)
        .where(inArray(schema.pickChecks.pickId, legs.map((l) => l.pick.id)))
        .orderBy(desc(schema.pickChecks.checkedAt))
    : [];
  return cs.map((c) => ({
    id: c.id,
    slateDate: c.slateDate,
    number: c.number,
    kind: (c.kind === "short" ? "short" : "standard") as CouponKind,
    mode: c.mode,
    bookmaker: c.bookmaker as Bookmaker,
    totalOdds: c.totalOdds,
    combinedProb: c.combinedProb,
    summary: c.summary,
    status: c.status as Result,
    createdAt: c.createdAt,
    settledAt: c.settledAt,
    validation: c.validation as CouponView["validation"],
    legs: legs
      .filter((l) => l.pick.couponId === c.id)
      .map(({ pick, event, analysis }) => ({
        pickId: pick.id,
        eventId: event.id,
        sport: event.sport as Sport,
        competition: event.competitionName,
        country: event.country,
        home: event.homeName,
        away: event.awayName,
        startTime: pick.startTime,
        market: pick.market as Market,
        selection: pick.selection as Selection,
        line: pick.line,
        bookmaker: pick.bookmaker as Bookmaker,
        price: pick.price,
        modelProb: pick.modelProb,
        blendedProb: pick.blendedProb,
        confidence: pick.confidence as Confidence,
        result: pick.result as Result,
        finalScore: pick.finalScore,
        recommendedAt: pick.recommendedAt,
        analysis: {
          id: analysis.id,
          dataQuality: analysis.dataQuality,
          marketProb: analysis.marketProb,
          ev: analysis.ev,
          detail: analysis.detail as AnalysisDetail,
          narrative: (analysis.narrative as Narrative | null) ?? null,
          narrativeSource: analysis.narrativeSource,
        },
        checks: checks
          .filter((k) => k.pickId === pick.id)
          .map((k) => ({ checkedAt: k.checkedAt, priceNow: k.priceNow, available: k.available, lineupStatus: k.lineupStatus, alerts: k.alerts })),
      })),
  }));
}

// ─────────────────────────── Slate (events + latest analysis) ───────────────────────────

export interface SlateRow {
  id: string;
  sport: Sport;
  competitionId: string;
  competition: string;
  country: string | null;
  tier: number | null;
  home: string;
  away: string;
  startTime: string;
  status: string;
  isDemo: boolean;
  analysis: null | {
    id: number;
    stage: string;
    confidence: Confidence;
    codes: string[];
    dataQuality: number;
    market: Market | null;
    selection: Selection | null;
    line: number | null;
    bookmaker: Bookmaker | null;
    price: number | null;
    blendedProb: number | null;
    ev: number | null;
    reason: string | null;
    /** READY | PARTIAL | INSUFFICIENT | MATCHING_ERROR — null when statistics were not requested. */
    dataStatus: string | null;
  };
  bookmakers: Bookmaker[];
  onCoupon: number | null;
}

export async function slate(date: string): Promise<{ run: RunRow | null; rows: SlateRow[] }> {
  const db = await getDb();
  const run = await latestRun(date);
  const evs = await db.select().from(schema.events).where(eq(schema.events.slateDate, date)).orderBy(asc(schema.events.startTime));
  if (!evs.length) return { run, rows: [] };
  const ids = evs.map((e) => e.id);
  const runIds = run
    ? (await db.select({ id: schema.analysisRuns.id }).from(schema.analysisRuns).where(and(eq(schema.analysisRuns.slateDate, date), sql`${schema.analysisRuns.status} <> 'running'`))).map((r) => r.id)
    : [];
  const an = runIds.length
    ? await db
        .select({
          runId: schema.analyses.runId,
          id: schema.analyses.id,
          eventId: schema.analyses.eventId,
          stage: schema.analyses.stage,
          confidence: schema.analyses.confidence,
          codes: schema.analyses.rejectionCodes,
          dataQuality: schema.analyses.dataQuality,
          market: schema.analyses.market,
          selection: schema.analyses.selection,
          line: schema.analyses.line,
          bookmaker: schema.analyses.bookmaker,
          price: schema.analyses.price,
          blendedProb: schema.analyses.blendedProb,
          ev: schema.analyses.ev,
          reasons: sql<string[] | null>`${schema.analyses.detail} -> 'reasons'`,
          dataStatus: sql<string | null>`${schema.analyses.detail} -> 'coverage' ->> 'status'`,
        })
        .from(schema.analyses)
        .where(and(inArray(schema.analyses.runId, runIds), inArray(schema.analyses.eventId, ids)))
        .orderBy(desc(schema.analyses.runId))
    : [];
  const books = run
    ? await db
        .selectDistinct({ eventId: schema.oddsQuotes.eventId, bookmaker: schema.oddsQuotes.bookmaker })
        .from(schema.oddsQuotes)
        .where(and(inArray(schema.oddsQuotes.eventId, ids), eq(schema.oddsQuotes.fetchedAt, run.asOf), eq(schema.oddsQuotes.available, true)))
    : [];
  const picks = await db
    .select({ eventId: schema.picks.eventId, couponId: schema.picks.couponId, number: schema.coupons.number, analysisId: schema.picks.analysisId })
    .from(schema.picks)
    .innerJoin(schema.coupons, eq(schema.picks.couponId, schema.coupons.id))
    .where(eq(schema.picks.slateDate, date));
  // Per event: the analysis behind its published pick, else the newest one made before
  // kick-off, else the newest one (rows arrive newest run first).
  const pickBy = new Map(picks.map((p) => [p.eventId, p]));
  const anBy = new Map<string, (typeof an)[number]>();
  for (const a of an) {
    const cur = anBy.get(a.eventId);
    const p = pickBy.get(a.eventId);
    if (p?.analysisId === a.id) anBy.set(a.eventId, a);
    else if (!cur) anBy.set(a.eventId, a);
    else if (p?.analysisId !== cur.id && cur.codes.includes("ALREADY_STARTED") && !a.codes.includes("ALREADY_STARTED")) anBy.set(a.eventId, a);
  }
  return {
    run,
    rows: evs.map((e) => {
      const a = anBy.get(e.id);
      return {
        id: e.id,
        sport: e.sport as Sport,
        competitionId: e.competitionId,
        competition: e.competitionName,
        country: e.country,
        tier: e.tier,
        home: e.homeName,
        away: e.awayName,
        startTime: e.startTime,
        status: e.status,
        isDemo: e.isDemo,
        analysis: a
          ? {
              id: a.id,
              stage: a.stage,
              confidence: a.confidence as Confidence,
              codes: a.codes,
              dataQuality: a.dataQuality,
              market: a.market as Market | null,
              selection: a.selection as Selection | null,
              line: a.line,
              bookmaker: a.bookmaker as Bookmaker | null,
              price: a.price,
              blendedProb: a.blendedProb,
              ev: a.ev,
              reason: a.reasons?.[0] ?? null,
              dataStatus: a.dataStatus ?? null,
            }
          : null,
        bookmakers: [...new Set(books.filter((b) => b.eventId === e.id).map((b) => b.bookmaker as Bookmaker))],
        onCoupon: picks.find((p) => p.eventId === e.id)?.number ?? null,
      };
    }),
  };
}

// ─────────────────────────── Event detail ───────────────────────────

export async function eventDetail(id: string) {
  const db = await getDb();
  const [event] = await db.select().from(schema.events).where(eq(schema.events.id, id));
  if (!event) return null;
  const [dossierRow] = await db.select().from(schema.dossiers).where(eq(schema.dossiers.eventId, id));
  const analyses = await db
    .select({ a: schema.analyses, run: { id: schema.analysisRuns.id, asOf: schema.analysisRuns.asOf, trigger: schema.analysisRuns.trigger } })
    .from(schema.analyses)
    .innerJoin(schema.analysisRuns, eq(schema.analyses.runId, schema.analysisRuns.id))
    .where(eq(schema.analyses.eventId, id))
    .orderBy(desc(schema.analyses.id));
  const lastFetch = await db
    .select({ f: sql<string>`max(${schema.oddsQuotes.fetchedAt})` })
    .from(schema.oddsQuotes)
    .where(eq(schema.oddsQuotes.eventId, id));
  const latestAt = lastFetch[0]?.f ?? null;
  const quotes = latestAt
    ? await db
        .select()
        .from(schema.oddsQuotes)
        .where(and(eq(schema.oddsQuotes.eventId, id), eq(schema.oddsQuotes.fetchedAt, new Date(latestAt).toISOString())))
    : [];
  const [pick] = await db
    .select({ pick: schema.picks, number: schema.coupons.number, couponStatus: schema.coupons.status })
    .from(schema.picks)
    .innerJoin(schema.coupons, eq(schema.picks.couponId, schema.coupons.id))
    .where(eq(schema.picks.eventId, id));
  // The analysis that matters: the one a published pick came from; otherwise the latest one
  // made before kick-off (later runs only record that the event has already started).
  const chosen =
    (pick && analyses.find((x) => x.a.id === pick.pick.analysisId)) ?? analyses.find((x) => !x.a.rejectionCodes.includes("ALREADY_STARTED")) ?? analyses[0];
  const latest = chosen?.a ?? null;
  const history =
    latest?.market != null
      ? await db
          .select({ fetchedAt: schema.oddsQuotes.fetchedAt, bookmaker: schema.oddsQuotes.bookmaker, price: schema.oddsQuotes.price })
          .from(schema.oddsQuotes)
          .where(
            and(
              eq(schema.oddsQuotes.eventId, id),
              eq(schema.oddsQuotes.market, latest.market),
              eq(schema.oddsQuotes.selection, latest.selection!),
              latest.line == null ? sql`${schema.oddsQuotes.line} is null` : eq(schema.oddsQuotes.line, latest.line),
            ),
          )
          .orderBy(asc(schema.oddsQuotes.fetchedAt))
      : [];
  const checks = pick
    ? await db.select().from(schema.pickChecks).where(eq(schema.pickChecks.pickId, pick.pick.id)).orderBy(desc(schema.pickChecks.checkedAt))
    : [];
  return {
    event: { ...event, sport: event.sport as Sport },
    dossier: (dossierRow?.data as EventDossier | undefined) ?? null,
    analysis: latest
      ? {
          ...latest,
          confidence: latest.confidence as Confidence,
          market: latest.market as Market | null,
          selection: latest.selection as Selection | null,
          bookmaker: latest.bookmaker as Bookmaker | null,
          detail: latest.detail as AnalysisDetail,
          narrative: (latest.narrative as Narrative | null) ?? null,
          asOf: chosen!.run.asOf,
        }
      : null,
    runs: analyses.map(({ a, run }) => ({ runId: run.id, asOf: run.asOf, trigger: run.trigger, confidence: a.confidence as Confidence, stage: a.stage, codes: a.rejectionCodes, price: a.price })),
    quotes: quotes.map((q) => ({ ...q, bookmaker: q.bookmaker as Bookmaker, market: q.market as Market, selection: q.selection as Selection })),
    quotesAt: latestAt ? new Date(latestAt).toISOString() : null,
    history,
    pick: pick ? { ...pick.pick, couponNumber: pick.number, couponStatus: pick.couponStatus, checks } : null,
  };
}

// ─────────────────────────── Runs / history ───────────────────────────

export async function runs(limit = 60): Promise<RunRow[]> {
  const db = await getDb();
  return (await db.select(runCols).from(schema.analysisRuns).orderBy(desc(schema.analysisRuns.id)).limit(limit)) as RunRow[];
}

export async function runById(id: number): Promise<RunRow | null> {
  const db = await getDb();
  const [r] = await db.select(runCols).from(schema.analysisRuns).where(eq(schema.analysisRuns.id, id));
  return (r as RunRow) ?? null;
}

export interface RunAnalysisRow {
  id: number;
  eventId: string;
  sport: Sport;
  competition: string;
  home: string;
  away: string;
  startTime: string;
  stage: string;
  confidence: Confidence;
  codes: string[];
  dataQuality: number;
  market: Market | null;
  selection: Selection | null;
  line: number | null;
  bookmaker: Bookmaker | null;
  price: number | null;
  modelProb: number | null;
  marketProb: number | null;
  blendedProb: number | null;
  ev: number | null;
  reasons: string[];
  supporting: number;
  risks: number;
}

export async function runAnalyses(runId: number): Promise<RunAnalysisRow[]> {
  const db = await getDb();
  const rows = await db
    .select({ a: schema.analyses, e: schema.events })
    .from(schema.analyses)
    .innerJoin(schema.events, eq(schema.analyses.eventId, schema.events.id))
    .where(eq(schema.analyses.runId, runId))
    .orderBy(asc(schema.events.startTime));
  return rows.map(({ a, e }) => {
    const d = a.detail as AnalysisDetail;
    return {
      id: a.id,
      eventId: e.id,
      sport: e.sport as Sport,
      competition: e.competitionName,
      home: e.homeName,
      away: e.awayName,
      startTime: e.startTime,
      stage: a.stage,
      confidence: a.confidence as Confidence,
      codes: a.rejectionCodes,
      dataQuality: a.dataQuality,
      market: a.market as Market | null,
      selection: a.selection as Selection | null,
      line: a.line,
      bookmaker: a.bookmaker as Bookmaker | null,
      price: a.price,
      modelProb: a.modelProb,
      marketProb: a.marketProb,
      blendedProb: a.blendedProb,
      ev: a.ev,
      reasons: d.reasons ?? [],
      supporting: d.supporting?.length ?? 0,
      risks: d.risks?.length ?? 0,
    };
  });
}

// ─────────────────────────── Performance ───────────────────────────

export async function performance(opts: { tax: boolean; sport?: Sport | "all"; since?: string }) {
  const db = await getDb();
  const settings = await loadSettings();
  const cs = await db
    .select()
    .from(schema.coupons)
    .where(opts.since ? sql`${schema.coupons.slateDate} >= ${opts.since}` : undefined)
    .orderBy(asc(schema.coupons.slateDate));
  const ps = await db
    .select({ p: schema.picks, sport: schema.events.sport })
    .from(schema.picks)
    .innerJoin(schema.events, eq(schema.picks.eventId, schema.events.id))
    .where(opts.since ? sql`${schema.picks.slateDate} >= ${opts.since}` : undefined);
  const couponOutcomes: CouponOutcome[] = cs.map((c) => ({
    id: c.id,
    slateDate: c.slateDate,
    status: c.status as Result,
    legs: ps.filter((x) => x.p.couponId === c.id).map((x) => ({ price: x.p.price, result: x.p.result as Result })),
  }));
  const pickOutcomes: PickOutcome[] = ps
    .filter((x) => !opts.sport || opts.sport === "all" || x.sport === opts.sport)
    .map((x) => ({
      sport: x.sport as Sport,
      market: x.p.market as Market,
      bookmaker: x.p.bookmaker as Bookmaker,
      price: x.p.price,
      blendedProb: x.p.blendedProb,
      result: x.p.result as Result,
    }));
  const o = { stake: settings.stakeUnits, bankroll: settings.bankrollUnits, tax: opts.tax };
  const summary = summarize(couponOutcomes, o);
  const graded = pickOutcomes.filter((p) => p.result === "WIN" || p.result === "LOSS");
  const pickWins = graded.filter((p) => p.result === "WIN").length;
  const modes = [...new Set(cs.map((c) => c.mode))];
  return {
    settings: { stake: settings.stakeUnits, bankroll: settings.bankrollUnits },
    modes,
    summary,
    couponCi: wilson(summary.won, summary.won + summary.lost),
    picks: {
      total: pickOutcomes.length,
      graded: graded.length,
      wins: pickWins,
      hitRate: graded.length ? pickWins / graded.length : null,
      expected: graded.length ? graded.reduce((a, p) => a + p.blendedProb, 0) / graded.length : null,
      ci: wilson(pickWins, graded.length),
    },
    series: cumulative(couponOutcomes, o),
    bySport: breakdown(pickOutcomes, "sport", opts.tax),
    byMarket: breakdown(pickOutcomes, "market", opts.tax),
    byBookmaker: breakdown(pickOutcomes, "bookmaker", opts.tax),
    byOdds: breakdown(pickOutcomes, "odds", opts.tax),
    calibration: calibration(pickOutcomes),
    verdict: sampleVerdict(summary.settled, graded.length),
  };
}

export async function recentForm(days = 30) {
  const { addDays } = await import("@/lib/time");
  const p = await performance({ tax: true, since: addDays(warsawDate(), -days) });
  return { summary: p.summary, series: p.series, verdict: p.verdict, picks: p.picks };
}

// ─────────────────────────── Sources ───────────────────────────

export async function sources() {
  const db = await getDb();
  const health = await db.select().from(schema.sourceHealth);
  return {
    mode: appMode(),
    integrated: integratedSources(),
    evaluated: EVALUATED_SOURCES,
    health: health.map((h) => ({ ...h, requestsToday: h.requestsDay === warsawDate() ? h.requestsToday : 0 })),
  };
}

// ─────────────────────────── Data sources monitor ───────────────────────────

export type GapReason = "provider_lacks" | "matching" | "no_stats" | "errors";

/**
 * Per provider: what the latest LIVE run fetched, linked and failed, and per
 * competition: whether missing statistics come from the provider (it does not
 * list the event) or from our side (the event is listed but could not be linked).
 */
export async function sourcesMonitor() {
  const db = await getDb();
  const runs = await db
    .select({ id: schema.analysisRuns.id, asOf: schema.analysisRuns.asOf, finishedAt: schema.analysisRuns.finishedAt, slateDate: schema.analysisRuns.slateDate, status: schema.analysisRuns.status })
    .from(schema.analysisRuns)
    .where(and(eq(schema.analysisRuns.mode, "LIVE"), sql`${schema.analysisRuns.status} <> 'running'`))
    .orderBy(desc(schema.analysisRuns.id))
    .limit(10);
  if (!runs.length) return { run: null, providers: [], history: [], gaps: [], totals: null };
  const run = runs[0];
  const all = await db
    .select()
    .from(schema.providerRuns)
    .where(inArray(schema.providerRuns.runId, runs.map((r) => r.id)))
    .orderBy(desc(schema.providerRuns.runId));
  const providers = all.filter((p) => p.runId === run.id);
  const history = runs.map((r) => ({
    runId: r.id,
    asOf: r.asOf,
    slateDate: r.slateDate,
    rows: all.filter((p) => p.runId === r.id).map((p) => ({ source: p.source, role: p.role, status: p.status, errors: p.errors, rateLimited: p.rateLimited })),
  }));

  const rows = await db
    .select({
      sport: schema.events.sport,
      competition: schema.events.competitionName,
      status: sql<string | null>`${schema.analyses.detail} -> 'coverage' ->> 'status'`,
      attempts: sql<Array<{ source: string; outcome: string; confidence: number | null }> | null>`${schema.analyses.detail} -> 'coverage' -> 'attempts'`,
    })
    .from(schema.analyses)
    .innerJoin(schema.events, eq(schema.analyses.eventId, schema.events.id))
    .where(and(eq(schema.analyses.runId, run.id), sql`${schema.analyses.detail} ? 'coverage'`));

  const byComp = new Map<string, { sport: string; competition: string; total: number; ready: number; partial: number; insufficient: number; matching: number; reasons: Record<GapReason, number> }>();
  const totals = { events: 0, ready: 0, partial: 0, insufficient: 0, matching: 0, reasons: { provider_lacks: 0, matching: 0, no_stats: 0, errors: 0 } as Record<GapReason, number> };
  for (const r of rows) {
    const k = `${r.sport}|${r.competition}`;
    const c = byComp.get(k) ?? { sport: r.sport, competition: r.competition, total: 0, ready: 0, partial: 0, insufficient: 0, matching: 0, reasons: { provider_lacks: 0, matching: 0, no_stats: 0, errors: 0 } };
    c.total++;
    totals.events++;
    const key = ({ READY: "ready", PARTIAL: "partial", MATCHING_ERROR: "matching", INSUFFICIENT: "insufficient" } as const)[r.status ?? ""];
    if (key) {
      c[key]++;
      totals[key]++;
    }
    if (r.status === "INSUFFICIENT" || r.status === "MATCHING_ERROR") {
      const at = r.attempts ?? [];
      // Why nothing came back, judged from what every asked source answered.
      const reason: GapReason = at.some((a) => a.outcome === "error" || a.outcome === "rate_limited")
        ? "errors"
        : at.some((a) => a.outcome === "ambiguous" || (a.outcome === "not_found" && (a.confidence ?? 0) >= 0.55))
          ? "matching"
          : at.some((a) => a.outcome === "no_data" || a.outcome === "matched" || a.outcome === "same_source")
            ? "no_stats"
            : "provider_lacks";
      c.reasons[reason]++;
      totals.reasons[reason]++;
    }
    byComp.set(k, c);
  }
  const gaps = [...byComp.values()]
    .filter((c) => c.insufficient + c.matching > 0)
    .sort((a, b) => b.insufficient + b.matching - (a.insufficient + a.matching) || b.total - a.total)
    .slice(0, 25);
  return { run, providers, history, gaps, totals };
}

/** Trial of prices above the market's fair price: every find, newest day first, and the running verdict. */
export async function valueBets() {
  const db = await getDb();
  const rows = await db
    .select({ bet: schema.valueBets, event: schema.events })
    .from(schema.valueBets)
    .innerJoin(schema.events, eq(schema.valueBets.eventId, schema.events.id))
    .orderBy(desc(schema.valueBets.startTime));
  const bets = rows.map(({ bet: b, event: e }) => ({
    id: b.id,
    slateDate: b.slateDate,
    startTime: b.startTime,
    sport: e.sport as Sport,
    competition: e.competitionName,
    home: e.homeName,
    away: e.awayName,
    market: b.market as Market,
    selection: b.selection as Selection,
    line: b.line,
    bookmaker: b.bookmaker as Bookmaker,
    price: b.price,
    fairProb: b.fairProb,
    books: b.books,
    result: b.result as Result,
    finalScore: b.finalScore,
    closingProb: b.closingProb,
  }));
  return { bets, trial: valueTrial(bets) };
}
export type ValueBetView = Awaited<ReturnType<typeof valueBets>>["bets"][number];
