/**
 * Saves / restores the database as a table-by-table dump, for the GitHub Pages
 * workflow (the `data` branch). A dump is much smaller than PGlite's data
 * directory, whose write-ahead log alone takes ~180 MB.
 *   npm run db:snapshot -- save <dir>      → <dir>/manifest.json + one binary COPY file per table
 *   npm run db:snapshot -- restore <dir>   → into an empty database (migrations run first)
 * Provider caches (api_cache) are not kept: the next run fetches afresh.
 */
import fs from "node:fs";
import path from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import { getDb } from "../src/server/db";

/** Parents before children, so foreign keys hold while restoring. */
const ORDER = ["settings", "source_health", "events", "event_mappings", "analysis_runs", "provider_runs", "odds_quotes", "dossiers", "analyses", "coupons", "picks", "pick_checks"];
const SKIP = new Set(["api_cache"]);

interface Manifest {
  savedAt: string;
  tables: Array<{ name: string; columns: string[]; rows: number; file: string }>;
}

async function client(): Promise<PGlite> {
  if (process.env.DATABASE_URL) throw new Error("db-snapshot works on the PGlite database (unset DATABASE_URL)");
  const db = (await getDb()) as unknown as { $client: PGlite };
  return db.$client;
}

const ident = (s: string) => `"${s.replaceAll('"', '""')}"`;

async function tables(pg: PGlite): Promise<string[]> {
  const r = await pg.query<{ t: string }>("select tablename as t from pg_tables where schemaname = 'public'");
  const names = r.rows.map((x) => x.t).filter((t) => !SKIP.has(t));
  return [...ORDER.filter((t) => names.includes(t)), ...names.filter((t) => !ORDER.includes(t)).sort()];
}

async function save(dir: string) {
  const pg = await client();
  fs.mkdirSync(dir, { recursive: true });
  const manifest: Manifest = { savedAt: new Date().toISOString(), tables: [] };
  for (const name of await tables(pg)) {
    const cols = await pg.query<{ c: string }>(
      "select column_name as c from information_schema.columns where table_schema = 'public' and table_name = $1 order by ordinal_position",
      [name],
    );
    const columns = cols.rows.map((x) => x.c);
    const res = await pg.query(`copy ${ident(name)} (${columns.map(ident).join(", ")}) to '/dev/blob' with (format binary)`);
    const file = `${name}.copy`;
    fs.writeFileSync(path.join(dir, file), Buffer.from(await res.blob!.arrayBuffer()));
    const rows = (await pg.query<{ n: number }>(`select count(*)::int as n from ${ident(name)}`)).rows[0].n;
    manifest.tables.push({ name, columns, rows, file });
  }
  fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(manifest, null, 2));
  console.log(`saved ${manifest.tables.length} tables: ${manifest.tables.map((t) => `${t.name} ${t.rows}`).join(", ")}`);
}

async function restore(dir: string) {
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8")) as Manifest;
  const pg = await client();
  const known = new Set(await tables(pg));
  for (const t of manifest.tables) {
    if (!known.has(t.name)) {
      console.warn(`skipping ${t.name}: no such table any more`);
      continue;
    }
    const existing = (await pg.query<{ n: number }>(`select count(*)::int as n from ${ident(t.name)}`)).rows[0].n;
    if (existing) throw new Error(`${t.name} is not empty — restore goes into a fresh database only`);
    const blob = new Blob([fs.readFileSync(path.join(dir, t.file))]);
    await pg.query(`copy ${ident(t.name)} (${t.columns.map(ident).join(", ")}) from '/dev/blob' with (format binary)`, [], { blob });
  }
  // Serial ids continue after the restored rows.
  const seqs = await pg.query<{ t: string; c: string; s: string }>(
    "select table_name as t, column_name as c, pg_get_serial_sequence(quote_ident(table_name), column_name) as s from information_schema.columns where table_schema = 'public' and column_default like 'nextval(%'",
  );
  for (const q of seqs.rows) {
    if (q.s) await pg.query(`select setval($1, coalesce((select max(${ident(q.c)}) from ${ident(q.t)}), 0) + 1, false)`, [q.s]);
  }
  console.log(`restored ${manifest.tables.length} tables from ${manifest.savedAt}`);
}

async function main() {
  const [cmd, dir] = process.argv.slice(2);
  if (!dir || (cmd !== "save" && cmd !== "restore")) throw new Error("usage: db-snapshot save|restore <dir>");
  await (cmd === "save" ? save(dir) : restore(dir));
  process.exit(0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
