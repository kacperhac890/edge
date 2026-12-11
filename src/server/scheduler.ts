import { warsawDate, warsawToUtc } from "@/lib/time";
import { getDb, schema } from "./db";
import { and, eq, gte } from "drizzle-orm";
import { recheckUpcoming, runAnalysis, RunBusyError, settleDue } from "./engine/pipeline";
import { logger } from "./lib/logger";
import { purgeExpiredCache } from "./lib/http";
import { loadSettings } from "./settings";

/**
 * In-process scheduler for single-server deployments (EDGE_SCHEDULER=internal).
 * Every 5 minutes: run today's analysis once after `analysisTime`, re-check
 * upcoming picks, settle finished events. Serverless deployments should set
 * EDGE_SCHEDULER=off and call /api/cron/* instead.
 */
declare global {
  var __edgeScheduler: NodeJS.Timeout | undefined;
}

async function tick() {
  const now = new Date();
  try {
    const settings = await loadSettings();
    const today = warsawDate(now);
    const db = await getDb();
    // The day's own run: one made on the day itself, after the scheduled hour. A run made
    // the evening before (analysis of "tomorrow") does not count — odds and line-ups move.
    const due = warsawToUtc(today, settings.analysisTime);
    const done = await db
      .select({ id: schema.analysisRuns.id })
      .from(schema.analysisRuns)
      .where(and(eq(schema.analysisRuns.slateDate, today), gte(schema.analysisRuns.asOf, due.toISOString())))
      .limit(1);
    if (!done.length && now >= due) {
      await settleDue(now);
      await runAnalysis({ trigger: "schedule" });
      await purgeExpiredCache();
    }
    await recheckUpcoming(now);
    await settleDue(now);
  } catch (e) {
    if (!(e instanceof RunBusyError)) logger.error("scheduler tick failed", { error: e instanceof Error ? e.message : String(e) });
  }
}

export function startScheduler() {
  if (globalThis.__edgeScheduler) return;
  globalThis.__edgeScheduler = setInterval(tick, 5 * 60_000);
  setTimeout(tick, 15_000);
  logger.info("internal scheduler started", { everyMin: 5 });
}
