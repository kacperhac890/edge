import "server-only";
import { eq, lt, sql } from "drizzle-orm";
import type { z } from "zod";
import { getDb, schema } from "../db";
import { logger } from "./logger";

/**
 * Outbound HTTP for every data adapter:
 *  - timeout, retries with exponential backoff + jitter (5xx, 429, network)
 *  - honours Retry-After
 *  - per-source minimum spacing between calls (rate limits)
 *  - optional Postgres-backed response cache with TTL
 *  - zod validation of every response body
 *  - health/quota bookkeeping per source (shown in "Źródła danych")
 * Secrets travel only in headers/params built by the adapter; URLs logged
 * here have credentials stripped.
 */

export class SourceError extends Error {
  constructor(
    public source: string,
    message: string,
    public status?: number,
  ) {
    super(message);
  }
}

interface FetchOpts<T> {
  source: string;
  url: string;
  headers?: Record<string, string>;
  schema: z.ZodType<T>;
  /** Cache TTL in seconds; omit to bypass the cache. */
  ttl?: number;
  timeoutMs?: number;
  retries?: number;
  minIntervalMs?: number;
}

const lastCall = new Map<string, number>();

function redact(url: string) {
  return url.replace(/([?&](?:apiKey|APIkey|api_key|key|token)=)[^&]+/gi, "$1***");
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function fetchJson<T>(o: FetchOpts<T>): Promise<T> {
  const db = await getDb();
  const cacheKey = `${o.source}:${redact(o.url)}`;
  if (o.ttl) {
    const hit = await db.select().from(schema.apiCache).where(eq(schema.apiCache.key, cacheKey)).limit(1);
    if (hit[0] && new Date(hit[0].expiresAt).getTime() > Date.now()) {
      const parsed = o.schema.safeParse(hit[0].value);
      if (parsed.success) return parsed.data;
    }
  }

  const retries = o.retries ?? 3;
  let attempt = 0;
  let lastErr: unknown;
  while (attempt <= retries) {
    const gap = o.minIntervalMs ?? 250;
    const prev = lastCall.get(o.source) ?? 0;
    const wait = prev + gap - Date.now();
    if (wait > 0) await sleep(wait);
    lastCall.set(o.source, Date.now());

    const started = Date.now();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), o.timeoutMs ?? 15_000);
    try {
      const res = await fetch(o.url, { headers: { Accept: "application/json", ...o.headers }, signal: ctrl.signal, cache: "no-store" });
      clearTimeout(timer);
      await recordCall(o.source, Date.now() - started, res.ok ? null : `HTTP ${res.status}`);
      if (res.status === 429 || res.status >= 500) {
        const ra = Number(res.headers.get("retry-after"));
        const backoff = Number.isFinite(ra) && ra > 0 ? ra * 1000 : 2 ** attempt * 800 + Math.random() * 400;
        lastErr = new SourceError(o.source, `HTTP ${res.status}`, res.status);
        if (attempt < retries) {
          await sleep(Math.min(backoff, 20_000));
          attempt++;
          continue;
        }
        throw lastErr;
      }
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new SourceError(o.source, `HTTP ${res.status}: ${body.slice(0, 200)}`, res.status);
      }
      const json = await res.json();
      const parsed = o.schema.safeParse(json);
      if (!parsed.success) {
        const msg = `Nieoczekiwany format odpowiedzi: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`;
        await recordCall(o.source, 0, msg);
        throw new SourceError(o.source, msg);
      }
      if (o.ttl) {
        const expiresAt = new Date(Date.now() + o.ttl * 1000).toISOString();
        await db
          .insert(schema.apiCache)
          .values({ key: cacheKey, value: json, expiresAt })
          .onConflictDoUpdate({ target: schema.apiCache.key, set: { value: json, expiresAt } });
      }
      return parsed.data;
    } catch (e) {
      clearTimeout(timer);
      if (e instanceof SourceError && e.status && e.status < 500 && e.status !== 429) throw e;
      if (e instanceof SourceError && !e.status) throw e;
      lastErr = e;
      if (attempt >= retries) break;
      logger.warn("http retry", { source: o.source, url: redact(o.url), attempt, error: (e as Error).message });
      await sleep(2 ** attempt * 600 + Math.random() * 300);
      attempt++;
    }
  }
  const msg = lastErr instanceof Error ? lastErr.message : "Nieznany błąd";
  await recordCall(o.source, 0, msg);
  throw new SourceError(o.source, msg);
}

export async function recordCall(source: string, latencyMs: number, error: string | null) {
  try {
    const db = await getDb();
    const today = new Date().toISOString().slice(0, 10);
    const now = new Date().toISOString();
    await db
      .insert(schema.sourceHealth)
      .values({
        source,
        requestsDay: today,
        requestsToday: 1,
        lastLatencyMs: latencyMs || null,
        lastOkAt: error ? null : now,
        lastErrorAt: error ? now : null,
        lastError: error,
      })
      .onConflictDoUpdate({
        target: schema.sourceHealth.source,
        set: {
          requestsToday: sql`case when ${schema.sourceHealth.requestsDay} = ${today} then ${schema.sourceHealth.requestsToday} + 1 else 1 end`,
          requestsDay: today,
          ...(latencyMs ? { lastLatencyMs: latencyMs } : {}),
          ...(error ? { lastErrorAt: now, lastError: error } : { lastOkAt: now }),
        },
      });
  } catch (e) {
    logger.warn("source health bookkeeping failed", e);
  }
}

export async function purgeExpiredCache() {
  const db = await getDb();
  await db.delete(schema.apiCache).where(lt(schema.apiCache.expiresAt, new Date().toISOString()));
}
