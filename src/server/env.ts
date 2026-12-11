import "server-only";
import path from "node:path";

/**
 * Server-only environment. Keys never leave this module except as booleans
 * ("configured: true/false") — the UI never receives a secret.
 */
function read(name: string): string | undefined {
  const v = process.env[name];
  return v && v.trim() !== "" ? v.trim() : undefined;
}

export const env = {
  databaseUrl: read("DATABASE_URL"),
  dataDir: path.resolve(/*turbopackIgnore: true*/ process.cwd(), read("EDGE_DATA_DIR") ?? ".data"),
  apiSportsKey: read("APISPORTS_KEY"),
  apiTennisKey: read("API_TENNIS_KEY"),
  arbiscanKey: read("ARBISCAN_API_KEY"),
  oddsApiIoKey: read("ODDS_API_IO_KEY"),
  /** Betclic PL offer via the betclic.pl web app's unofficial endpoint; on unless BETCLIC_SOURCE=off. */
  betclic: (read("BETCLIC_SOURCE") ?? "on").toLowerCase() !== "off",
  /** Flashscore statistics via flashscore.com's own feeds; on unless FLASHSCORE_SOURCE=off. */
  flashscore: (read("FLASHSCORE_SOURCE") ?? "on").toLowerCase() !== "off",
  anthropicKey: read("ANTHROPIC_API_KEY"),
  anthropicModel: read("ANTHROPIC_MODEL") ?? "claude-opus-5-5",
  cronSecret: read("CRON_SECRET"),
  /** Password for actions (analysis, settings, source checks) on a public deployment. */
  adminPassword: read("EDGE_ADMIN_PASSWORD"),
  /** How many candidates per run get a stats dossier (each costs ~10 Flashscore requests). */
  dossierCap: Math.min(1500, Math.max(50, Number(read("EDGE_DOSSIER_CAP")) || 600)),
  scheduler: (read("EDGE_SCHEDULER") ?? "internal") as "internal" | "off",
};

export type AppMode = "LIVE" | "DEMO";

/**
 * LIVE requires at least one real calendar source AND one real Polish odds
 * source (Betclic PL counts as both). Anything less runs the synthetic DEMO
 * providers end to end — we never mix fabricated data into a live slate.
 */
export function appMode(): AppMode {
  const hasCalendar = Boolean(env.apiSportsKey || env.apiTennisKey || env.betclic);
  const hasOdds = Boolean(env.arbiscanKey || env.oddsApiIoKey || env.betclic);
  return hasCalendar && hasOdds ? "LIVE" : "DEMO";
}
