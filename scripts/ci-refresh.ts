/**
 * Refresh used by the GitHub Pages workflow (.github/workflows/pages.yml):
 * analyse the day(s), settle finished picks, re-check upcoming legs, then trim
 * the database before it is stored for the next run.
 *   npm run ci:refresh                 → today, plus tomorrow from 15:00 Warsaw time
 *   npm run ci:refresh -- 2026-12-13   → the given day(s)
 *   npm run ci:refresh -- --settle-only → no analysis: settle and re-check only
 */
import { sql } from "drizzle-orm";
import { getDb } from "../src/server/db";
import { recheckUpcoming, runAnalysis, settleDue } from "../src/server/engine/pipeline";
import { addDays, warsawDate, warsawHour } from "../src/lib/time";

/** Odds snapshots and per-run analyses are kept this long; coupons, picks and their analyses forever. */
const KEEP_DAYS = 14;

async function main() {
  const today = warsawDate();
  const settleOnly = process.argv.includes("--settle-only");
  const days = process.argv.slice(2).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
  if (!days.length && !settleOnly) {
    days.push(today);
    if (warsawHour(new Date()) >= 15) days.push(addDays(today, 1));
  }
  let failed = false;
  for (const day of days) {
    const r = await runAnalysis({ trigger: "manual", slateDate: day });
    console.log(`${day}: run #${r.runId} ${r.status}`);
    for (const s of r.steps) console.log(`  ${s.status.padEnd(7)} ${s.label.padEnd(28)} ${String(s.ms).padStart(7)} ms  ${s.detail}`);
    console.log("  counts", JSON.stringify(r.counts));
    if (r.status === "error") {
      failed = true;
      console.log(`::warning::Analiza ${day} zakończyła się błędem — strona pokaże ostatnie dane`);
    }
  }
  console.log("settlement", JSON.stringify(await settleDue(new Date())));
  console.log("recheck", JSON.stringify(await recheckUpcoming(new Date())));

  const db = await getDb();
  const cutoff = new Date(Date.now() - KEEP_DAYS * 86_400_000).toISOString();
  await db.execute(sql`delete from odds_quotes where fetched_at < ${cutoff}`);
  await db.execute(sql`delete from analyses a using analysis_runs r where a.run_id = r.id and r.as_of < ${cutoff} and not exists (select 1 from picks p where p.analysis_id = a.id)`);
  console.log("database trimmed");
  // A failed analysis still publishes: the site shows the failed run and the last good data.
  console.log(failed ? "done with errors" : "done");
  process.exit(0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
