/**
 * CLI: run the daily analysis now (or for a given date/time) and settle due picks.
 *   npm run analyze                 → slate for today, as of now
 *   npm run analyze -- 2026-12-10   → that slate, as of 08:00 Warsaw
 */
import { runAnalysis, settleDue } from "../src/server/engine/pipeline";
import { warsawToUtc } from "../src/lib/time";

async function main() {
  const date = process.argv[2];
  const asOf = date ? warsawToUtc(date, process.argv[3] ?? "08:00") : new Date();
  const r = await runAnalysis({ trigger: "cli", asOf, slateDate: date });
  console.log(`run #${r.runId} ${r.status}`);
  for (const s of r.steps) console.log(`  ${s.status.padEnd(7)} ${s.label.padEnd(28)} ${String(s.ms).padStart(6)} ms  ${s.detail}`);
  console.log("counts", r.counts);
  const st = await settleDue(new Date());
  console.log("settlement", st);
  process.exit(0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
