import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { appMode, env } from "../env";
import * as schema from "./schema";

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

const MIGRATIONS = path.join(/*turbopackIgnore: true*/ process.cwd(), "drizzle");

/**
 * Two interchangeable PostgreSQL backends behind one Drizzle client:
 *  - DATABASE_URL set  → node-postgres pool (production PostgreSQL)
 *  - otherwise         → PGlite (real Postgres compiled to WASM) in .data/
 * Both run the same SQL migrations, including the immutability triggers.
 */
async function connect(): Promise<Db> {
  if (env.databaseUrl) {
    const pgMod = await import("pg");
    const pg = (pgMod as unknown as { default?: typeof pgMod }).default ?? pgMod;
    const { drizzle } = await import("drizzle-orm/node-postgres");
    const { migrate } = await import("drizzle-orm/node-postgres/migrator");
    const pool = new pg.Pool({
      connectionString: env.databaseUrl,
      max: Number(process.env.DATABASE_POOL_MAX ?? 5),
    });
    const db = drizzle(pool, { schema });
    // Serverless instances may start side by side: one migrates, the others wait for it.
    const lock = await pool.connect();
    try {
      await lock.query("select pg_advisory_lock(727001)");
      await migrate(db, { migrationsFolder: MIGRATIONS });
    } finally {
      await lock.query("select pg_advisory_unlock(727001)").catch(() => {});
      lock.release();
    }
    return db as unknown as Db;
  }
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  // DEMO and LIVE never share a database: synthetic history must not mix
  // with real recommendations (PostgreSQL via DATABASE_URL is LIVE-only use).
  let dir = path.join(env.dataDir, appMode() === "LIVE" ? "pglite-live" : "pglite");
  fs.mkdirSync(dir, { recursive: true });
  // A static build renders pages in several worker processes at once, and a
  // PGlite directory takes one process: each worker reads its own copy.
  if (process.env.NEXT_PUBLIC_EDGE_STATIC === "1" && process.env.NEXT_PHASE === "phase-production-build") {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), "edge-pglite-"));
    fs.cpSync(dir, copy, { recursive: true });
    process.on("exit", () => fs.rmSync(copy, { recursive: true, force: true }));
    dir = copy;
  }
  const client = new PGlite(dir);
  await client.waitReady;
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: MIGRATIONS });
  return db as unknown as Db;
}

declare global {
  var __edgeDb: Promise<Db> | undefined;
}

export function getDb(): Promise<Db> {
  if (!globalThis.__edgeDb) {
    globalThis.__edgeDb = connect().catch((e) => {
      globalThis.__edgeDb = undefined;
      throw e;
    });
  }
  return globalThis.__edgeDb;
}

export { schema };
