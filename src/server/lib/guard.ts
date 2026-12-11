import "server-only";
import { env } from "../env";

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
