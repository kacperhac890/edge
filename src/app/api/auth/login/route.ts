import { NextResponse } from "next/server";
import { ADMIN_COOKIE, ADMIN_MAX_AGE_SEC, checkPassword, loginEnabled, sameOrigin, sessionToken } from "@/server/lib/guard";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "Niedozwolone źródło żądania" }, { status: 403 });
  if (!loginEnabled()) return NextResponse.json({ error: "Logowanie nie jest skonfigurowane (brak EDGE_ADMIN_PASSWORD)." }, { status: 503 });
  const body = (await req.json().catch(() => ({}))) as { password?: unknown };
  const password = typeof body.password === "string" ? body.password : "";
  if (!checkPassword(password)) {
    // Slows down guessing; the password itself is the real protection.
    await sleep(800);
    return NextResponse.json({ error: "Nieprawidłowe hasło." }, { status: 401 });
  }
  const res = NextResponse.json({ ok: true });
  res.cookies.set(ADMIN_COOKIE, sessionToken()!, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: ADMIN_MAX_AGE_SEC,
  });
  return res;
}
