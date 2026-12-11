import { after, NextResponse } from "next/server";
import { analysisDays, warsawDate } from "@/lib/time";
import { RunBusyError } from "@/server/engine/pipeline";
import { currentJob, driveJob, jobActive, jobClaimable, resumeStalled, startJob } from "@/server/jobs";
import { ACTION_DENIED, canActRequest, sameOrigin } from "@/server/lib/guard";
import { runningRun } from "@/server/queries";

export const maxDuration = 300;

/**
 * A full day takes several minutes, longer than an HTTP request should hang.
 * POST starts an analysis job and answers at once; the job runs after the
 * response (in passes on a serverless host). GET reports progress and, when
 * it is over, the outcome.
 */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "Niedozwolone źródło żądania" }, { status: 403 });
  if (!canActRequest(req)) return NextResponse.json({ error: ACTION_DENIED }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { date?: unknown };
  const today = warsawDate();
  const date = typeof body.date === "string" && body.date ? body.date : today;
  const allowed = analysisDays(today);
  if (!allowed.includes(date)) {
    return NextResponse.json({ error: `Analiza jest możliwa dla dni ${allowed[0]} – ${allowed[allowed.length - 1]}.` }, { status: 400 });
  }
  if (globalThis.__edgeRunLock || (await runningRun())) return NextResponse.json({ error: new RunBusyError().message }, { status: 409 });
  try {
    const job = await startJob(date, "manual", publicHost(req));
    after(() => driveJob(job.id));
    return NextResponse.json({ job }, { status: 202 });
  } catch (e) {
    if (e instanceof RunBusyError) return NextResponse.json({ error: e.message }, { status: 409 });
    throw e;
  }
}

/** The host the visitor reached us on: public, unlike Vercel's protected deployment URLs. */
function publicHost(req: Request): string | null {
  return req.headers.get("x-forwarded-host") ?? req.headers.get("host");
}

export async function GET() {
  const job = await currentJob();
  // Progress polls double as the job's safety net: a pass that died is picked up again.
  if (jobClaimable(job)) after(resumeStalled);
  const active = jobActive(job) || jobClaimable(job);
  const running = active || Boolean(await runningRun());
  const progress = active && job ? { slateDate: job.date, step: job.step ?? "Analiza", startedAt: job.startedAt } : null;
  return NextResponse.json({ job, running, progress }, { headers: { "cache-control": "no-store" } });
}
