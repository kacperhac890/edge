import { NextResponse } from "next/server";
import { ADMIN_COOKIE, sameOrigin } from "@/server/lib/guard";

export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "Niedozwolone źródło żądania" }, { status: 403 });
  const res = NextResponse.json({ ok: true });
  res.cookies.set(ADMIN_COOKIE, "", { httpOnly: true, sameSite: "lax", path: "/", maxAge: 0 });
  return res;
}
