import { after, NextResponse } from "next/server";
import { driveJob } from "@/server/jobs";
import { cronAuthorized } from "@/server/lib/guard";

export const maxDuration = 300;

/** Next pass of an analysis job; called by the job itself (Authorization: Bearer $CRON_SECRET). */
export async function POST(req: Request) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: "Brak autoryzacji" }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { id?: unknown };
  const id = Number(body.id);
  if (!Number.isFinite(id)) return NextResponse.json({ error: "Brak id zadania" }, { status: 400 });
  after(() => driveJob(id));
  return NextResponse.json({ accepted: id }, { status: 202 });
}
