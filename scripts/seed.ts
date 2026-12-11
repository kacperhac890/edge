/**
 * Builds DEMO history: runs the real pipeline for each of the last N days as of
 * that morning, then settles everything with demo results. Only works in DEMO
 * mode — it refuses to backfill a LIVE database with synthetic data.
 *   npm run seed            (45 days)
 *   npm run seed -- 20
 */
import { appMode } from "../src/server/env";
import { recheckUpcoming, runAnalysis, settleDue } from "../src/server/engine/pipeline";
import { getDb, schema } from "../src/server/db";
import { addDays, warsawDate, warsawToUtc } from "../src/lib/time";
import { loadSettings } from "../src/server/settings";

async function main() {
  if (appMode() !== "DEMO") {
    console.error("Seed działa tylko w trybie DEMO (brak kluczy API). Przerwano.");
    process.exit(1);
  }
  const days = Number(process.argv[2] ?? 45);
  const db = await getDb();
  const existing = await db.select({ id: schema.analysisRuns.id }).from(schema.analysisRuns).limit(1);
  if (existing.length) {
    console.log("Baza zawiera już przebiegi analizy — pomijam backfill (usuń .data/, aby zacząć od nowa).");
  } else {
    const settings = await loadSettings();
    const today = warsawDate();
    for (let i = days; i >= 1; i--) {
      const d = addDays(today, -i);
      const r = await runAnalysis({ trigger: "backfill", asOf: warsawToUtc(d, settings.analysisTime), slateDate: d, narratives: false });
      process.stdout.write(`${d}  ${r.status.padEnd(5)} HIGH ${String(r.counts.high).padStart(2)}  kupony ${r.counts.coupons}\n`);
    }
  }
  const s = await settleDue(new Date());
  console.log(`Rozliczono ${s.settled} typów, ${s.coupons} kuponów.`);
  const today = warsawDate();
  const [todayRun] = await db.select({ id: schema.analysisRuns.id }).from(schema.analysisRuns).where((await import("drizzle-orm")).eq(schema.analysisRuns.slateDate, today)).limit(1);
  if (!todayRun) {
    const settings = await loadSettings();
    const morning = warsawToUtc(today, settings.analysisTime);
    const asOf = new Date() < morning ? new Date() : morning;
    const r = await runAnalysis({ trigger: "schedule", asOf, slateDate: today });
    console.log(`Dzisiaj (${today}): ${r.status}, HIGH ${r.counts.high}, kupony ${r.counts.coupons}`);
    await settleDue(new Date());
    await recheckUpcoming(new Date());
  }
  process.exit(0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
