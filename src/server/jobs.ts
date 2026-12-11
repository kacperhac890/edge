import "server-only";
import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { dayWord, warsawDate } from "@/lib/time";
import { getDb, schema } from "./db";
import { recheckUpcoming, runAnalysis, RunBusyError, settleDue, type Trigger } from "./engine/pipeline";
import { env } from "./env";
import { setDeadline } from "./lib/deadline";
import { purgeExpiredCache } from "./lib/http";
import { kvGet, kvSet } from "./lib/kv";
import { logger } from "./lib/logger";

/**
 * One day's analysis as a job that survives between server invocations.
 *
 * A full day means ~1300 events, their Betclic odds and Flashscore statistics
 * for hundreds of candidates: several minutes of downloads. On a serverless
 * host one invocation may run only a few minutes, so the job advances in
 * passes: warm-up passes fill the database caches within a time budget, then
 * the real run analyses everything from those caches. Each pass hands over to
 * the next by calling the job endpoint again; on a single server it simply
 * loops in-process. Job state lives in the database, so any instance can
 * report progress.
 *
 * A pass holds a lease (renewed by a heartbeat). If a pass dies or a hand-over
 * gets lost, the lease goes stale and whoever looks at the job next (the
 * progress poll, a page view) claims it and carries on — at most one pass runs
 * at a time.
 */
export interface AnalysisJob {
  id: number;
  date: string;
  day: string;
  trigger: Trigger;
  startedAt: string;
  /** Last sign of life; a job silent for longer than STALE_MS is considered dead. */
  beatAt: string;
  phase: "warm" | "run";
  pass: number;
  step: string | null;
  finishedAt?: string;
  result?: { runId: number; status: string; counts: unknown };
  error?: string;
  /** Host the job was started from: where the next pass is requested (a public address). */
  origin?: string;
  /** Token of the pass currently working on the job; null between passes. */
  lease?: string | null;
  /** Problems the last download pass met (shown when the job fails). */
  note?: string;
}

export const serverless = Boolean(process.env.VERCEL);

const KEY = "job:analysis";
const TTL_SEC = 2 * 24 * 3600;
const STALE_MS = 7 * 60_000;
/** A lease without a heartbeat for this long is up for grabs. */
const LEASE_MS = 45_000;
const HEARTBEAT_MS = 15_000;
/** A job not finished this long after its start is given up. */
const GIVE_UP_MS = 45 * 60_000;
const MAX_PASSES = 8;
/** Time a warm-up pass may spend on new downloads (the function limit is 300 s). EDGE_PASS_BUDGET_SEC forces passes locally, for testing. */
const WARM_BUDGET_MS = Number(process.env.EDGE_PASS_BUDGET_SEC) > 0 ? Number(process.env.EDGE_PASS_BUDGET_SEC) * 1000 : serverless ? 200_000 : 0;
/** A pass that finished warming this quickly goes straight on to the real run. */
const INLINE_RUN_MS = 60_000;


export async function currentJob(): Promise<AnalysisJob | null> {
  return (await kvGet<AnalysisJob>(KEY))?.value ?? null;
}

async function save(job: AnalysisJob) {
  job.beatAt = new Date().toISOString();
  await kvSet(KEY, job, TTL_SEC);
}

export function jobActive(job: AnalysisJob | null): boolean {
  return Boolean(job && !job.finishedAt && Date.now() - new Date(job.beatAt).getTime() < STALE_MS);
}

/** Starts the analysis of `date`; throws RunBusyError while another job is alive. */
export async function startJob(date: string, trigger: Trigger, origin?: string | null): Promise<AnalysisJob> {
  const prev = await currentJob();
  if (jobActive(prev)) throw new RunBusyError();
  const now = new Date().toISOString();
  const job: AnalysisJob = {
    id: Math.max(Date.now(), (prev?.id ?? 0) + 1),
    date,
    day: dayWord(date, warsawDate()),
    trigger,
    startedAt: now,
    beatAt: now,
    phase: "warm",
    pass: 0,
    step: "Start",
    origin: origin ?? undefined,
    lease: null,
  };
  await save(job);
  return job;
}

/**
 * Runs one pass of the job. Returns true when another pass is needed; the
 * caller hands over (a new request on serverless, a loop locally).
 */
/** Takes the job for one pass if nobody holds a live lease on it; returns the job or null. */
async function claim(id: number): Promise<AnalysisJob | null> {
  const db = await getDb();
  const lease = randomUUID();
  const now = new Date();
  const cutoff = new Date(now.getTime() - LEASE_MS).toISOString();
  const v = schema.apiCache.value;
  const rows = await db
    .update(schema.apiCache)
    .set({ value: sql`${v} || ${JSON.stringify({ lease, beatAt: now.toISOString() })}::jsonb` })
    .where(
      and(
        eq(schema.apiCache.key, KEY),
        sql`(${v}->>'id')::bigint = ${id}`,
        sql`${v}->>'finishedAt' is null`,
        sql`(${v}->>'lease' is null or (${v}->>'beatAt')::timestamptz < ${cutoff}::timestamptz)`,
      ),
    )
    .returning({ value: v });
  return (rows[0]?.value as AnalysisJob | undefined) ?? null;
}

/** Whether the job is waiting for someone to run its next pass (between passes, or its pass died). */
export function jobClaimable(job: AnalysisJob | null): job is AnalysisJob {
  if (!job || job.finishedAt) return false;
  return !job.lease || Date.now() - new Date(job.beatAt).getTime() > LEASE_MS;
}

function problems(steps: Array<{ status: string; label: string; detail: string }>): string | undefined {
  const bad = steps.filter((s) => s.status === "error" || s.status === "warn").map((s) => `${s.label}: ${s.detail}`);
  return bad.length ? bad.join(" · ").slice(0, 600) : undefined;
}

export async function advanceJob(id: number): Promise<boolean> {
  const job = await claim(id);
  if (!job) return false;
  const started = Date.now();
  job.pass++;
  if (started - new Date(job.startedAt).getTime() > GIVE_UP_MS || job.pass > MAX_PASSES + 2) {
    job.error = `Analiza przerwana — nie zakończyła się w ${Math.round(GIVE_UP_MS / 60_000)} min.${job.note ? ` Ostatnie problemy: ${job.note}` : ""}`;
    job.finishedAt = new Date().toISOString();
    job.step = null;
    job.lease = null;
    await save(job);
    return false;
  }
  await save(job);
  const beat = setInterval(() => void save(job).catch(() => {}), HEARTBEAT_MS);
  let lastBeat = Date.now();
  globalThis.__edgeStepHook = (label) => {
    job.step = job.phase === "warm" ? `Pobieranie danych · ${label}` : label;
    if (Date.now() - lastBeat > 3000) {
      lastBeat = Date.now();
      void save(job).catch(() => {});
    }
  };
  try {
    if (job.phase === "warm") {
      setDeadline(WARM_BUDGET_MS ? started + WARM_BUDGET_MS : undefined);
      const warmed = await runAnalysis({ trigger: job.trigger, slateDate: job.date, warmOnly: true });
      setDeadline(undefined);
      job.note = problems(warmed.steps);
      if (!warmed.warmComplete) {
        if (job.pass >= MAX_PASSES) throw new Error(`Nie udało się pobrać danych w ${MAX_PASSES} przebiegach`);
        job.lease = null;
        await save(job);
        return true;
      }
      job.phase = "run";
      job.step = "Analiza";
      if (serverless && Date.now() - started > INLINE_RUN_MS) {
        job.lease = null;
        await save(job);
        return true;
      }
      await save(job);
    }
    await settleDue(new Date()).catch((e) => logger.warn("settle before run failed", { error: String(e) }));
    const r = await runAnalysis({ trigger: job.trigger, slateDate: job.date });
    job.result = { runId: r.runId, status: r.status, counts: r.counts };
    await recheckUpcoming(new Date()).catch((e) => logger.warn("recheck failed", { error: String(e) }));
    if (job.trigger === "schedule") await purgeExpiredCache().catch(() => {});
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    job.error = e instanceof RunBusyError ? e.message : `Analiza nie powiodła się: ${msg}${job.note ? ` (${job.note})` : ""}`.slice(0, 900);
    logger.error("analysis job failed", { id, date: job.date, pass: job.pass, error: msg, note: job.note });
  } finally {
    clearInterval(beat);
    setDeadline(undefined);
    globalThis.__edgeStepHook = undefined;
  }
  job.finishedAt = new Date().toISOString();
  job.step = null;
  job.lease = null;
  await save(job);
  return false;
}

/**
 * Keeps the job going after this pass. Serverless: a fresh invocation of the
 * job endpoint on the production domain, authorised with CRON_SECRET. Single
 * server: the next pass right here.
 */
export async function continueJob(id: number): Promise<void> {
  if (!serverless) {
    while (await advanceJob(id)) {
      /* next pass */
    }
    return;
  }
  // The address the job was started from is public; the deployment URLs may sit
  // behind Vercel's login (deployment protection). If the hand-over is lost
  // anyway, the next progress poll or page view resumes the job (see jobClaimable).
  const job = await currentJob();
  if (!env.cronSecret) {
    logger.warn("analysis job hand-over skipped: no CRON_SECRET", { id });
    return;
  }
  const hosts = [...new Set([job?.origin, process.env.VERCEL_PROJECT_PRODUCTION_URL, process.env.VERCEL_URL].filter((h): h is string => Boolean(h)))];
  const headers: Record<string, string> = { authorization: `Bearer ${env.cronSecret}`, "content-type": "application/json" };
  // Set by Vercel when "Protection Bypass for Automation" is on: lets the hand-over through deployment protection.
  if (process.env.VERCEL_AUTOMATION_BYPASS_SECRET) headers["x-vercel-protection-bypass"] = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
  for (const host of hosts) {
    const res = await fetch(`https://${host}/api/analyze/advance`, {
      method: "POST",
      headers,
      body: JSON.stringify({ id }),
      cache: "no-store",
      redirect: "manual",
    }).catch((e: unknown) => {
      logger.warn("analysis job hand-over failed", { id, host, error: String(e) });
      return null;
    });
    if (res?.status === 202) return;
    if (res) logger.warn("analysis job hand-over refused", { id, host, status: res.status });
  }
}

/** Resumes a job whose pass died or whose hand-over got lost. Cheap when there is nothing to do. */
export async function resumeStalled(): Promise<void> {
  try {
    const job = await currentJob();
    if (jobClaimable(job)) await driveJob(job.id);
  } catch (e) {
    logger.warn("resume failed", { error: e instanceof Error ? e.message : String(e) });
  }
}

const UPKEEP_KEY = "upkeep:last";
const UPKEEP_EVERY_SEC = 15 * 60;

/**
 * Serverless upkeep piggy-backed on page views (Vercel Hobby cron runs only
 * daily): at most every 15 minutes, settle finished events and re-check the
 * picks that start soon. Single servers do this in the internal scheduler.
 */
export async function maybeUpkeep(): Promise<void> {
  if (!serverless) return;
  await resumeStalled();
  try {
    if (await kvGet(UPKEEP_KEY)) return;
    await kvSet(UPKEEP_KEY, { at: new Date().toISOString() }, UPKEEP_EVERY_SEC);
    await settleDue(new Date());
    await recheckUpcoming(new Date());
  } catch (e) {
    logger.warn("upkeep failed", { error: e instanceof Error ? e.message : String(e) });
  }
}

/** One pass, then hand over if more is needed. Use inside `after()` or a background task. */
export async function driveJob(id: number): Promise<void> {
  if (!serverless) return continueJob(id);
  if (await advanceJob(id)) await continueJob(id);
}
