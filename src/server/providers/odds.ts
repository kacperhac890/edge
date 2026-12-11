import "server-only";
import { z } from "zod";
import type { Market, Selection, Sport } from "@/lib/domain";
import { addDays } from "@/lib/time";
import { env } from "../env";
import { fetchJson } from "../lib/http";
import { mapBookmaker, mapSport, nameSimilarity } from "./names";
import type { OddsEvent, OddsProvider, OddsQuoteInput } from "./types";

/**
 * Polish bookmaker odds. Two independent feeds behind one interface; the
 * pipeline keeps the freshest quote per bookmaker/market/selection/line.
 * A quote is only ever used if its own per-quote timestamp is fresh.
 */

// ───────────────────────────── ArbiScan ─────────────────────────────
// Docs: https://arbiscan.pl/en/odds-api/docs — header X-API-Key, GET /v1/odds
const ARB = "https://api.arbiscan.pl/v1";

const ArbOutcome = z.object({ name: z.string(), price: z.number(), last_update: z.string().optional(), point: z.number().nullable().optional() });
const ArbMarket = z.object({ key: z.string(), last_update: z.string().optional(), outcomes: z.array(ArbOutcome) });
const ArbBook = z.object({ key: z.string(), last_update: z.string().optional(), markets: z.array(ArbMarket) });
const ArbEvent = z.object({
  id: z.union([z.string(), z.number()]),
  sport: z.string(),
  league: z.string().nullable().optional(),
  home_team: z.string(),
  away_team: z.string(),
  commence_time: z.string(),
  bookmakers: z.array(ArbBook),
});
const ArbPage = z.object({ events: z.array(ArbEvent), has_more: z.boolean().optional(), next_cursor: z.string().nullable().optional() });

/** Maps a feed market key + outcome to our vocabulary. Unknown markets are skipped, never guessed. */
export function mapArbOutcome(
  marketKey: string,
  outcome: { name: string; point?: number | null },
  home: string,
  away: string,
): { market: Market; selection: Selection; line: number | null } | null {
  const [rawName, rawLine] = marketKey.split("|");
  const mk = rawName.toLowerCase().replace(/[^a-z0-9]/g, "");
  const line = rawLine != null ? Number.parseFloat(rawLine) : (outcome.point ?? null);
  const o = outcome.name.trim();
  const ol = o.toLowerCase();
  const side = (): Selection | null => {
    if (ol === "draw" || ol === "x" || ol === "remis") return "draw";
    if (ol === "1" || ol === "home" || nameSimilarity(o, home) >= 0.8) return "home";
    if (ol === "2" || ol === "away" || nameSimilarity(o, away) >= 0.8) return "away";
    return null;
  };
  if (mk === "h2h" || mk === "1x2" || mk === "moneyline" || mk === "matchwinner") {
    const s = side();
    return s ? { market: "match_winner", selection: s, line: null } : null;
  }
  if (mk === "doublechance" || mk === "dc") {
    const map: Record<string, Selection> = { "1x": "home_draw", x2: "draw_away", "12": "home_away" };
    const s = map[ol.replace(/\s/g, "")];
    return s ? { market: "double_chance", selection: s, line: null } : null;
  }
  if (mk === "drawnobet" || mk === "dnb") {
    const s = side();
    return s === "home" || s === "away" ? { market: "draw_no_bet", selection: s, line: null } : null;
  }
  if ((mk === "total" || mk === "totals" || mk === "overunder") && line != null && Number.isFinite(line)) {
    if (ol.startsWith("over") || ol.startsWith("powy")) return { market: "total", selection: "over", line };
    if (ol.startsWith("under") || ol.startsWith("poni")) return { market: "total", selection: "under", line };
    return null;
  }
  if ((mk === "handicap" || mk === "spreads" || mk === "spread" || mk === "ah") && line != null && Number.isFinite(line)) {
    const s = side();
    if (s !== "home" && s !== "away") return null;
    // Line on the key is the home line; away gets the mirrored line.
    const l = rawLine != null ? (s === "home" ? line : -line) : line;
    return { market: "handicap", selection: s, line: l };
  }
  if (mk === "btts" || mk === "bothteamstoscore") {
    if (ol === "yes" || ol === "tak") return { market: "btts", selection: "yes", line: null };
    if (ol === "no" || ol === "nie") return { market: "btts", selection: "no", line: null };
  }
  return null;
}

export const arbiscanOdds: OddsProvider = {
  info: {
    id: "arbiscan",
    name: "ArbiScan Odds API",
    kind: ["odds"],
    sports: ["football", "basketball", "tennis", "volleyball", "hockey", "handball"],
    bookmakers: ["sts", "superbet", "betclic", "fortuna", "betfan", "lvbet", "fuksiarz"],
    configured: Boolean(env.arbiscanKey),
    demo: false,
    docsUrl: "https://arbiscan.pl/en/odds-api/docs",
    envVar: "ARBISCAN_API_KEY",
    pricing: "Starter / Data / Data Plus (PLN/mies., osobna subskrypcja od skanera)",
    limits: "Starter 1 000 req/dzień, 15/min · Data 10 000/dzień, 30/min · Data Plus 100 000/dzień, 180/min",
    notes: "Niezależny feed prematch polskich bukmacherów (nie oficjalne API operatorów). Znacznik last_update per kurs — używany do kontroli świeżości.",
  },
  async health() {
    try {
      const r = await fetchJson({ source: "arbiscan", url: `${ARB}/health`, schema: z.object({ data_fresh: z.boolean().optional(), data_status: z.string().optional() }).passthrough() });
      return { ok: r.data_fresh !== false, detail: `data_status: ${r.data_status ?? "?"}` };
    } catch (e) {
      return { ok: false, detail: (e as Error).message };
    }
  },
  async fetchOdds(date, sports) {
    if (!env.arbiscanKey) return [];
    const from = new Date(`${date}T00:00:00+01:00`).toISOString();
    const to = new Date(`${addDays(date, 1)}T03:00:00+01:00`).toISOString();
    const out: OddsEvent[] = [];
    let cursor: string | null | undefined = undefined;
    for (let page = 0; page < 20; page++) {
      const qs = new URLSearchParams({ commence_from: from, commence_to: to, limit: "500", max_age_seconds: "900" });
      if (cursor) qs.set("cursor", cursor);
      const data: z.infer<typeof ArbPage> = await fetchJson({
        source: "arbiscan",
        url: `${ARB}/odds?${qs}`,
        headers: { "X-API-Key": env.arbiscanKey },
        schema: ArbPage,
        minIntervalMs: 4200, // Starter plan: 15 req/min
      });
      for (const e of data.events) {
        const sport = mapSport(e.sport);
        if (!sport || !sports.includes(sport)) continue;
        const quotes: OddsQuoteInput[] = [];
        for (const b of e.bookmakers) {
          const bm = mapBookmaker(b.key);
          if (!bm) continue;
          for (const m of b.markets) {
            for (const o of m.outcomes) {
              const mapped = mapArbOutcome(m.key, o, e.home_team, e.away_team);
              const ts = o.last_update ?? m.last_update ?? b.last_update;
              if (!mapped || !ts || !(o.price > 1)) continue;
              quotes.push({ bookmaker: bm, ...mapped, price: o.price, available: true, lastUpdate: new Date(ts).toISOString() });
            }
          }
        }
        out.push({ source: "arbiscan", sourceEventId: String(e.id), sport, league: e.league ?? "", home: e.home_team, away: e.away_team, startTime: new Date(e.commence_time).toISOString(), quotes });
      }
      if (!data.has_more || !data.next_cursor) break;
      cursor = data.next_cursor;
    }
    return out;
  },
  async fetchEventOdds(sourceEventId) {
    if (!env.arbiscanKey) return null;
    const e = await fetchJson({ source: "arbiscan", url: `${ARB}/events/${encodeURIComponent(sourceEventId)}`, headers: { "X-API-Key": env.arbiscanKey }, schema: ArbEvent }).catch(() => null);
    if (!e) return null;
    const sport = mapSport(e.sport);
    if (!sport) return null;
    const quotes: OddsQuoteInput[] = [];
    for (const b of e.bookmakers) {
      const bm = mapBookmaker(b.key);
      if (!bm) continue;
      for (const m of b.markets)
        for (const o of m.outcomes) {
          const mapped = mapArbOutcome(m.key, o, e.home_team, e.away_team);
          const ts = o.last_update ?? m.last_update ?? b.last_update;
          if (mapped && ts) quotes.push({ bookmaker: bm, ...mapped, price: o.price, available: true, lastUpdate: new Date(ts).toISOString() });
        }
    }
    return { source: "arbiscan", sourceEventId, sport, league: e.league ?? "", home: e.home_team, away: e.away_team, startTime: new Date(e.commence_time).toISOString(), quotes };
  },
};

// ───────────────────────────── Odds-API.io ─────────────────────────────
// Docs: https://docs.odds-api.io — query apiKey, /v3/events, /v3/odds/multi
const OAI = "https://api.odds-api.io/v3";
const OAI_BOOKS = ["STS PL", "Superbet PL", "Betclic PL", "eFortuna PL", "Betfan PL", "LVbet PL"];
const OAI_SPORT: Partial<Record<Sport, string>> = {
  football: "football",
  basketball: "basketball",
  tennis: "tennis",
  volleyball: "volleyball",
  hockey: "ice-hockey",
  handball: "handball",
  baseball: "baseball",
  rugby: "rugby",
  table_tennis: "table-tennis",
};
const OaiEvent = z.object({
  id: z.union([z.number(), z.string()]),
  home: z.string(),
  away: z.string(),
  date: z.string(),
  status: z.string().optional(),
  league: z.object({ name: z.string() }).passthrough().optional(),
}).passthrough();
const Price = z.union([z.string(), z.number()]).transform((v) => (typeof v === "number" ? v : Number.parseFloat(v)));
const OaiOdds = z.object({
  id: z.union([z.number(), z.string()]),
  home: z.string(),
  away: z.string(),
  date: z.string(),
  bookmakers: z.record(
    z.string(),
    z.array(
      z.object({
        name: z.string(),
        updatedAt: z.string().optional(),
        odds: z.array(z.object({ home: Price.optional(), draw: Price.optional(), away: Price.optional(), over: Price.optional(), under: Price.optional(), hdp: z.number().optional() }).passthrough()),
      }).passthrough(),
    ),
  ),
}).passthrough();

export const oddsApiIo: OddsProvider = {
  info: {
    id: "oddsapiio",
    name: "Odds-API.io",
    kind: ["odds"],
    sports: Object.keys(OAI_SPORT) as Sport[],
    bookmakers: ["sts", "superbet", "betclic", "fortuna", "betfan", "lvbet"],
    configured: Boolean(env.oddsApiIoKey),
    demo: false,
    docsUrl: "https://docs.odds-api.io",
    envVar: "ODDS_API_IO_KEY",
    pricing: "Solo £49 (2 bukm.) · Starter £99 (5) · Growth £179 (10) · Pro £229 (15) / mies.",
    limits: "5 000 req/h na planach płatnych; 10 wydarzeń na /odds/multi",
    notes: "Zapasowe źródło kursów: sts-pl, superbet-pl, betclic-pl, efortuna-pl, betfan-pl, lvbet-pl. Pełny schemat odpowiedzi do potwierdzenia na koncie z kluczem (OpenAPI).",
  },
  async fetchOdds(date, sports) {
    if (!env.oddsApiIoKey) return [];
    const key = env.oddsApiIoKey;
    const out: OddsEvent[] = [];
    for (const sport of sports) {
      const slug = OAI_SPORT[sport];
      if (!slug) continue;
      const from = new Date(`${date}T00:00:00+01:00`).toISOString();
      const to = new Date(`${addDays(date, 1)}T03:00:00+01:00`).toISOString();
      const events = await fetchJson({
        source: "oddsapiio",
        url: `${OAI}/events?apiKey=${encodeURIComponent(key)}&sport=${slug}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&status=pending`,
        schema: z.array(OaiEvent),
        minIntervalMs: 800,
      }).catch(() => []);
      for (let i = 0; i < events.length; i += 10) {
        const ids = events.slice(i, i + 10).map((e) => e.id).join(",");
        const odds = await fetchJson({
          source: "oddsapiio",
          url: `${OAI}/odds/multi?apiKey=${encodeURIComponent(key)}&eventIds=${ids}&bookmakers=${encodeURIComponent(OAI_BOOKS.join(","))}`,
          schema: z.array(OaiOdds),
          minIntervalMs: 800,
        }).catch(() => []);
        for (const e of odds) {
          const quotes: OddsQuoteInput[] = [];
          for (const [bookName, markets] of Object.entries(e.bookmakers)) {
            const bm = mapBookmaker(bookName);
            if (!bm) continue;
            for (const m of markets) {
              const ts = m.updatedAt ? new Date(m.updatedAt).toISOString() : null;
              if (!ts) continue; // no timestamp → cannot verify freshness → not used
              const name = m.name.toLowerCase();
              for (const o of m.odds) {
                const push = (market: Market, selection: Selection, line: number | null, price?: number) => {
                  if (price && price > 1) quotes.push({ bookmaker: bm, market, selection, line, price, available: true, lastUpdate: ts });
                };
                if (name === "ml" || name === "1x2" || name === "moneyline") {
                  push("match_winner", "home", null, o.home);
                  push("match_winner", "draw", null, o.draw);
                  push("match_winner", "away", null, o.away);
                } else if (name.includes("total") && o.hdp != null) {
                  push("total", "over", o.hdp, o.over);
                  push("total", "under", o.hdp, o.under);
                } else if ((name.includes("spread") || name.includes("handicap")) && o.hdp != null) {
                  push("handicap", "home", o.hdp, o.home);
                  push("handicap", "away", -o.hdp, o.away);
                }
              }
            }
          }
          out.push({ source: "oddsapiio", sourceEventId: String(e.id), sport, league: "", home: e.home, away: e.away, startTime: new Date(e.date).toISOString(), quotes });
        }
      }
    }
    return out;
  },
};
