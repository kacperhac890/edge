import { NextResponse } from "next/server";
import { analysisDays, dayWord, warsawDate } from "@/lib/time";
import { recheckUpcoming, runAnalysis, runProgress, RunBusyError, settleDue } from "@/server/engine/pipeline";
import { logger } from "@/server/lib/logger";
import { sameOrigin } from "@/server/lib/guard";
import { runningRun } from "@/server/queries";

/**
 * A full day takes several minutes (≈1300 events, odds and statistics for
 * hundreds of them), longer than an HTTP request should hang. POST starts the
 * run in this server process and answers at once; GET reports progress and,
 * when it is over, the outcome.
 */
interface ManualJob {
  id: number;
  date: string;
  day: string;
  startedAt: string;
  finishedAt?: string;
  result?: { runId: number; status: string; counts: unknown };
  error?: string;
}

declare global {
  var __edgeManualJob: ManualJob | undefined;
}

export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "Niedozwolone źródło żądania" }, { status: 403 });
  const body = (await req.json().catch(() => ({}))) as { date?: unknown };
  const today = warsawDate();
  const date = typeof body.date === "string" && body.date ? body.date : today;
  const allowed = analysisDays(today);
  if (!allowed.includes(date)) {
    return NextResponse.json({ error: `Analiza jest możliwa dla dni ${allowed[0]} – ${allowed[allowed.length - 1]}.` }, { status: 400 });
  }
  const current = globalThis.__edgeManualJob;
  if ((current && !current.finishedAt) || globalThis.__edgeRunLock || (await runningRun())) {
    return NextResponse.json({ error: new RunBusyError().message }, { status: 409 });
  }
  const job: ManualJob = { id: (current?.id ?? 0) + 1, date, day: dayWord(date, today), startedAt: new Date().toISOString() };
  globalThis.__edgeManualJob = job;
  void (async () => {
    try {
      await settleDue(new Date()).catch((e) => logger.warn("settle before run failed", { error: String(e) }));
      const r = await runAnalysis({ trigger: "manual", slateDate: date });
      job.result = { runId: r.runId, status: r.status, counts: r.counts };
      await recheckUpcoming(new Date()).catch((e) => logger.warn("recheck failed", { error: String(e) }));
    } catch (e) {
      job.error = e instanceof RunBusyError ? e.message : "Analiza nie powiodła się. Szczegóły w logach serwera.";
      logger.error("manual analysis failed", { date, error: e instanceof Error ? e.message : String(e) });
    } finally {
      job.finishedAt = new Date().toISOString();
    }
  })();
  return NextResponse.json({ job }, { status: 202 });
}

export async function GET() {
  const job = globalThis.__edgeManualJob ?? null;
  const running = Boolean(globalThis.__edgeRunLock) || Boolean(await runningRun());
  return NextResponse.json({ job, running, progress: runProgress() }, { headers: { "cache-control": "no-store" } });
}
