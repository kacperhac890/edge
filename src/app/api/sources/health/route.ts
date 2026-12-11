import { NextResponse } from "next/server";
import { ACTION_DENIED, canActRequest } from "@/server/lib/guard";
import { providerById } from "@/server/providers/registry";

/** Live connectivity check for one configured source (never returns keys). */
export async function GET(req: Request) {
  if (!canActRequest(req)) return NextResponse.json({ ok: false, detail: ACTION_DENIED }, { status: 401 });
  const id = new URL(req.url).searchParams.get("id") ?? "";
  const p = providerById(id);
  if (!p) return NextResponse.json({ ok: false, detail: "Nieznane źródło" }, { status: 404 });
  if (!p.info.configured)
    return NextResponse.json({ ok: false, detail: p.info.unofficial ? `Źródło wyłączone (${p.info.envVar}=off)` : `Brak klucza ${p.info.envVar ?? ""}`.trim() });
  if (!p.health) return NextResponse.json({ ok: true, detail: "Źródło nie udostępnia testu połączenia" });
  try {
    return NextResponse.json(await p.health());
  } catch (e) {
    return NextResponse.json({ ok: false, detail: e instanceof Error ? e.message : "Błąd połączenia" });
  }
}
