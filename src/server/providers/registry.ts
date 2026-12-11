import "server-only";
import { appMode, env } from "../env";
import { apiSportsCalendar, apiSportsResults, apiSportsStats } from "./apisports";
import { apiTennisCalendar, apiTennisResults, apiTennisStats } from "./apitennis";
import { betclicCalendar, betclicOdds } from "./betclic";
import { flashscoreHealth, flashscoreInfo } from "./flashscore";
import { demoCalendar, demoOdds, demoResults, demoStats } from "./demo";
import { arbiscanOdds, oddsApiIo } from "./odds";
import type { CalendarProvider, OddsProvider, ProviderInfo, ResultsProvider, StatsProvider } from "./types";

/**
 * The only place that decides which adapters run. LIVE uses every configured
 * real adapter; DEMO uses the synthetic world for every role. Adding a vendor
 * = one adapter file + one line here.
 */
export function activeProviders(): {
  mode: "LIVE" | "DEMO";
  calendar: CalendarProvider[];
  odds: OddsProvider[];
  stats: StatsProvider[];
  results: ResultsProvider[];
} {
  if (appMode() === "DEMO") {
    return { mode: "DEMO", calendar: [demoCalendar], odds: [demoOdds], stats: [demoStats], results: [demoResults] };
  }
  const licensedCalendar = Boolean(env.apiSportsKey || env.apiTennisKey);
  return {
    mode: "LIVE",
    // Betclic's listing is the calendar only when no licensed calendar is set:
    // licensed calendars carry the ids their stats/results endpoints need, and
    // two calendars would list every match twice.
    calendar: [
      env.apiSportsKey ? apiSportsCalendar : null,
      env.apiTennisKey ? apiTennisCalendar : null,
      env.betclic && !licensedCalendar ? betclicCalendar : null,
    ].filter(Boolean) as CalendarProvider[],
    odds: [env.arbiscanKey ? arbiscanOdds : null, env.oddsApiIoKey ? oddsApiIo : null, env.betclic ? betclicOdds : null].filter(Boolean) as OddsProvider[],
    stats: [env.apiSportsKey ? apiSportsStats : null, env.apiTennisKey ? apiTennisStats : null].filter(Boolean) as StatsProvider[],
    results: [env.apiSportsKey ? apiSportsResults : null, env.apiTennisKey ? apiTennisResults : null].filter(Boolean) as ResultsProvider[],
  };
}

export function providerById(id: string) {
  const flashscore = { info: flashscoreInfo, health: flashscoreHealth };
  const all = [apiSportsCalendar, apiTennisCalendar, arbiscanOdds, oddsApiIo, betclicCalendar, flashscore, demoCalendar];
  return all.find((p) => p.info.id === id) ?? null;
}

/** Integrated adapters, configured or not. */
export function integratedSources(): ProviderInfo[] {
  return [betclicCalendar.info, flashscoreInfo, apiSportsCalendar.info, apiTennisCalendar.info, arbiscanOdds.info, oddsApiIo.info, {
    id: "anthropic",
    name: "Anthropic API (Claude)",
    kind: [],
    sports: [],
    configured: Boolean(env.anthropicKey),
    demo: false,
    docsUrl: "https://platform.claude.com/docs",
    envVar: "ANTHROPIC_API_KEY",
    pricing: `${env.anthropicModel}: rozliczenie za tokeny (wg cennika Anthropic)`,
    limits: "Wywoływany tylko dla typów na kuponach",
    notes: "Warstwa interpretacji: pisze „WHY THIS PICK?” wyłącznie z arkusza faktów; strażnik odrzuca każdą liczbę spoza danych.",
  }];
}

/** Sources evaluated during research and deliberately not integrated. */
export const EVALUATED_SOURCES: Array<{ name: string; verdict: string; reason: string; url: string }> = [
  {
    name: "FBref",
    verdict: "Nie zintegrowano",
    reason: "Strona za ochroną Cloudflare (odpowiedź 403 „Just a moment…” dla zapytań spoza przeglądarki). Obejście ochrony antybotowej nie wchodzi w grę.",
    url: "https://fbref.com",
  },
  {
    name: "Understat",
    verdict: "Rezerwowe",
    reason: "xG tylko dla 6 lig (EPL, LaLiga, Bundesliga, Serie A, Ligue 1, RPL); dane ładowane skryptem strony, bez stabilnego punktu JSON. Flashscore podaje xG meczowe dla tych samych lig, więc Understat nie zwiększyłby pokrycia.",
    url: "https://understat.com",
  },
  {
    name: "football-data.org",
    verdict: "Do dodania po uzyskaniu klucza",
    reason: "Wymaga klucza (bez niego 403). Darmowy plan: 12 rozgrywek, 10 zapytań/min, terminarz, wyniki, tabele i H2H — bez xG. Łańcuch statystyk przyjmuje nowe źródło jako kolejny fallback.",
    url: "https://www.football-data.org",
  },
  {
    name: "balldontlie",
    verdict: "Do dodania po uzyskaniu klucza",
    reason: "Wymaga klucza (bez niego 401). Darmowy plan obejmuje wyłącznie NBA (5 zapytań/min); oferta Betclic to głównie ligi europejskie, a wyniki NBA podaje już Flashscore.",
    url: "https://www.balldontlie.io",
  },
  {
    name: "OddsPapi",
    verdict: "Rezerwowe",
    reason: "API v4 z kursami Fortuna PL (efortuna.pl) potwierdzone; pokrycie STS/Superbet/Betclic niezweryfikowane. Darmowo 250 req/mies. — za mało na dzienną analizę.",
    url: "https://oddspapi.io",
  },
  {
    name: "The Odds API",
    verdict: "Nie zintegrowano",
    reason: "Regiony (np. eu) zamiast polskich operatorów — brak gwarancji kursów STS/Fortuna/Superbet.",
    url: "https://the-odds-api.com",
  },
  {
    name: "Sportradar / Statscore / Opta",
    verdict: "Docelowo (enterprise)",
    reason: "Najpełniejsze dane (xG, składy, kontuzje) dla wielu dyscyplin, ale licencja enterprise. Adapter można dodać bez zmian w silniku.",
    url: "https://sportradar.com",
  },
  {
    name: "SportMonks",
    verdict: "Alternatywa dla piłki",
    reason: "Piłka nożna z xG i kursami; dobra alternatywa dla API-Football przy rozbudowie.",
    url: "https://www.sportmonks.com",
  },
];
