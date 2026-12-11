import "server-only";
import { eq } from "drizzle-orm";
import { getDb, schema } from "../db";

/**
 * Small JSON key–value store on top of the api_cache table: state that must
 * survive between serverless invocations (analysis jobs, cached listings).
 */
export async function kvGet<T>(key: string): Promise<{ value: T; expiresAt: string } | null> {
  const db = await getDb();
  const [hit] = await db.select().from(schema.apiCache).where(eq(schema.apiCache.key, key)).limit(1);
  if (!hit || new Date(hit.expiresAt).getTime() <= Date.now()) return null;
  return { value: hit.value as T, expiresAt: hit.expiresAt };
}

export async function kvSet(key: string, value: unknown, ttlSec: number) {
  const db = await getDb();
  const expiresAt = new Date(Date.now() + ttlSec * 1000).toISOString();
  await db
    .insert(schema.apiCache)
    .values({ key, value, expiresAt })
    .onConflictDoUpdate({ target: schema.apiCache.key, set: { value, expiresAt } });
}
