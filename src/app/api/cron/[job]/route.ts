import { after, NextResponse } from "next/server";
import { warsawDate } from "@/lib/time";
import { recheckUpcoming, RunBusyError, settleDue } from "@/server/engine/pipeline";
import { driveJob, startJob } from "@/server/jobs";
import { env } from "@/server/env";
import { cronAuthorized } from "@/server/lib/guard";

export const maxDuration = 300;

/**
 * External scheduler entry points (Vercel Cron, system cron, GitHub Actions):
 *   GET /api/cron/daily | /api/cron/recheck | /api/cron/settle | /api/cron/upkeep
 * daily starts today's analysis job (it runs in passes after the response).
 * with `Authorization: Bearer $CRON_SECRET`.
 */
export async function GET(req: Request, ctx: { params: Promise<{ job: string }> }) {
  if (!env.cronSecret) return NextResponse.json({ error: "CRON_SECRET nie jest ustawiony" }, { status: 503 });
  if (!cronAuthorized(req)) return NextResponse.json({ error: "Brak autoryzacji" }, { status: 401 });
  const { job } = await ctx.params;
  try {
    switch (job) {
      case "daily": {
        const j = await startJob(warsawDate(), "schedule", req.headers.get("x-forwarded-host") ?? req.headers.get("host"));
        after(() => driveJob(j.id));
        return NextResponse.json({ job: j.id, date: j.date }, { status: 202 });
      }
      case "upkeep":
        return NextResponse.json({ settled: await settleDue(), rechecked: await recheckUpcoming() });
      case "recheck":
        return NextResponse.json(await recheckUpcoming());
      case "settle":
        return NextResponse.json(await settleDue());
      default:
        return NextResponse.json({ error: "Nieznane zadanie" }, { status: 404 });
    }
  } catch (e) {
    if (e instanceof RunBusyError) return NextResponse.json({ error: e.message }, { status: 409 });
    return NextResponse.json({ error: e instanceof Error ? e.message : "Błąd" }, { status: 500 });
  }
}
