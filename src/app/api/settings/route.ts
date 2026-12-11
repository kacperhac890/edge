import { NextResponse } from "next/server";
import { ACTION_DENIED, canActRequest, sameOrigin } from "@/server/lib/guard";
import { loadSettings, saveSettings } from "@/server/settings";

export async function GET() {
  return NextResponse.json(await loadSettings());
}

export async function PUT(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "Niedozwolone źródło żądania" }, { status: 403 });
  if (!canActRequest(req)) return NextResponse.json({ error: ACTION_DENIED }, { status: 401 });
  const body = await req.json().catch(() => null);
  const r = await saveSettings(body);
  if (!r.ok) return NextResponse.json({ errors: r.errors }, { status: 422 });
  return NextResponse.json(r.settings);
}
