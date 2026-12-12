import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { env } from "../env";
import { STATIC_SITE } from "@/lib/links";

/** Mutating UI endpoints accept same-origin requests only (CSRF guard). */
export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/** Cron endpoints: `Authorization: Bearer $CRON_SECRET`, constant-time compare. */
export function cronAuthorized(req: Request): boolean {
  if (!env.cronSecret) return false;
  const got = req.headers.get("authorization") ?? "";
  const want = `Bearer ${env.cronSecret}`;
  if (got.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= got.charCodeAt(i) ^ want.charCodeAt(i);
  return diff === 0;
}

// ───────────────────────── admin session ─────────────────────────
//
// Anyone may look at the analyses; actions that start downloads or change
// settings need the admin password (EDGE_ADMIN_PASSWORD). The session cookie
// holds an HMAC derived from the password, so changing the password signs
// every session out. Without a password set, actions stay open on a local
// install and closed on a hosted one.

export const ADMIN_COOKIE = "edge_admin";
export const ADMIN_MAX_AGE_SEC = 30 * 24 * 3600;
const hosted = Boolean(process.env.VERCEL);

function token(): string | null {
  if (!env.adminPassword) return null;
  return createHmac("sha256", env.adminPassword).update("edge-admin-session-v1").digest("base64url");
}

function same(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function checkPassword(password: string): boolean {
  return Boolean(env.adminPassword) && same(password, env.adminPassword!);
}

export function sessionToken(): string | null {
  return token();
}

/** Whether actions are allowed for a request carrying this cookie value. */
function allowed(cookie: string | undefined): boolean {
  const t = token();
  if (!t) return !hosted;
  return Boolean(cookie) && same(cookie!, t);
}

/** Route handlers: may this request start an analysis, change settings, …? */
export function canActRequest(req: Request): boolean {
  const raw = req.headers.get("cookie") ?? "";
  const m = raw.match(new RegExp(`(?:^|;\\s*)${ADMIN_COOKIE}=([^;]+)`));
  return allowed(m ? decodeURIComponent(m[1]) : undefined);
}

/** Server components: same question, from the incoming cookies. */
export async function canAct(): Promise<boolean> {
  if (STATIC_SITE) return false;
  return allowed((await cookies()).get(ADMIN_COOKIE)?.value);
}

/** Whether the site has a login at all (a password is configured). */
export function loginEnabled(): boolean {
  return !STATIC_SITE && Boolean(env.adminPassword);
}

export const ACTION_DENIED = "Ta akcja wymaga zalogowania (hasło administratora).";
