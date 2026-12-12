import { recheckUpcoming, RunBusyError, settleDue } from "./engine/pipeline";
import { logger } from "./lib/logger";

/**
 * In-process scheduler for single-server deployments (EDGE_SCHEDULER=internal).
 * Every 5 minutes: re-check upcoming picks and settle finished events. The
 * analysis itself never starts on its own — only from the "Analizuj" button.
 * Serverless deployments should set EDGE_SCHEDULER=off and call /api/cron/* instead.
 */
declare global {
  var __edgeScheduler: NodeJS.Timeout | undefined;
}

async function tick() {
  const now = new Date();
  try {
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
