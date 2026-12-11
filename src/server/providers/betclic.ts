import "server-only";
import type { Sport } from "@/lib/domain";
import { warsawDate } from "@/lib/time";
import { env } from "../env";
import { checkDeadline, DeadlineError } from "../lib/deadline";
import { recordCall, SourceError } from "../lib/http";
import { kvGet, kvSet } from "../lib/kv";
import { logger } from "../lib/logger";
import {
  BETCLIC_SPORT,
  concat,
  encodeStringField,
  encodeVarintField,
  grpcFrame,
  mapMarkets,
  parseMatchDetail,
  parseMatchList,
  readFrames,
  sportSlug,
  teamsOf,
  type BcMatch,
} from "./betclic-proto";
import { normName } from "./names";
import type { CalendarProvider, NormalizedEvent, OddsEvent, OddsProvider, ProviderInfo } from "./types";

/**
 * Betclic Polska — read-only client for the offering API used by betclic.pl's
 * own web app (gRPC-web on offering.begmedia.com, Polish regulation).
 *
 * UNOFFICIAL: Betclic publishes no public API and gives no guarantees; the
 * protocol was reverse-engineered (github.com/TapsHTS/betclic-api) and can
 * change without notice. We keep it polite: ≤3 parallel requests, a minimum
 * gap between calls, and we only read the public pre-match offer. Any parse
 * failure drops the data — it is never guessed.
 */

const SOURCE = "betclic";
const BASE = "https://offering.begmedia.com/web/offering.access.api/offering.access.api";
const PAGE = 40;
const MAX_PAGES = 40;
const CONCURRENCY = 3;
const MIN_GAP_MS = 100;
/** Listing and match details are cached in the database, so the passes of one analysis share them. */
const LIST_TTL_SEC = 20 * 60;
// Under the 30-minute odds-age limit, so cached prices still count as fresh in the final run.
const DETAIL_TTL_SEC = 25 * 60;
const TIMEOUT_MS = 12_000;

const HEADERS: Record<string, string> = {
  "Content-Type": "application/grpc-web+proto",
  Accept: "*/*",
  "x-grpc-web": "1",
  "x-bg-ref-platform": "DESKTOP",
  "x-bg-regulation": "PL",
  "x-bg-ref-brand": "BETCLIC",
  "x-bg-ref-regulator-zone": "PL",
  Origin: "https://www.betclic.pl",
  Referer: "https://www.betclic.pl/",
  "Accept-Language": "pl-PL,pl;q=0.9",
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
};

export const betclicInfo: ProviderInfo = {
  id: SOURCE,
  name: "Betclic Polska (nieoficjalne API strony)",
  kind: ["calendar", "odds"],
  sports: Object.keys(BETCLIC_SPORT) as Sport[],
  bookmakers: ["betclic"],
  configured: env.betclic,
  demo: false,
  unofficial: true,
  docsUrl: "https://github.com/TapsHTS/betclic-api",
  envVar: "BETCLIC_SOURCE",
  pricing: "Bez opłat i bez klucza",
  limits: "Brak publicznych limitów — EDGE ogranicza się do 3 równoległych zapytań; tylko oferta przedmeczowa",
  notes:
    "Nieoficjalne: ten sam endpoint, z którego korzysta strona betclic.pl (regulacja PL). Betclic go nie udostępnia ani nie gwarantuje — może przestać działać bez ostrzeżenia, a korzystanie podlega regulaminowi Betclic (tylko do użytku osobistego). Daje terminarz i kursy Betclic; nie daje statystyk, składów ani wyników.",
};

// ───────────────────────────── transport ─────────────────────────────

let lastCall = 0;
let inFlight = 0;
const queue: Array<() => void> = [];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (inFlight >= CONCURRENCY) await new Promise<void>((r) => queue.push(r));
  inFlight++;
  try {
    checkDeadline();
    const wait = lastCall + MIN_GAP_MS - Date.now();
    lastCall = Math.max(Date.now(), lastCall + MIN_GAP_MS);
    if (wait > 0) await sleep(wait);
    return await fn();
  } finally {
    inFlight--;
    queue.shift()?.();
  }
}

/**
 * One unary gRPC-web call. The server keeps the stream open to push live
 * updates, so we stop reading as soon as the first complete data frame has
 * arrived (the snapshot) instead of waiting for a trailer that never comes.
 */
async function call(method: string, payload: Uint8Array, attempt = 0): Promise<Uint8Array> {
  return slot(async () => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    const started = Date.now();
    try {
      const res = await fetch(`${BASE}.${method}`, { method: "POST", headers: HEADERS, body: grpcFrame(payload), signal: ctrl.signal, cache: "no-store" });
      if (!res.ok || !res.body) throw new SourceError(SOURCE, `HTTP ${res.status}`, res.status);
      const reader = res.body.getReader();
      let buf = new Uint8Array(0);
      for (;;) {
        const { done, value } = await reader.read();
        if (value) buf = concat([buf, value]);
        const frames = readFrames(buf);
        const data = frames.find((f) => f.flags === 0);
        if (data) {
          ctrl.abort();
          await recordCall(SOURCE, Date.now() - started, null);
          return data.data;
        }
        const trailer = frames.find((f) => f.flags & 0x80);
        if (trailer) {
          const t = new TextDecoder().decode(trailer.data);
          throw new SourceError(SOURCE, `gRPC: ${t.replace(/\r?\n/g, " ").trim().slice(0, 160)}`);
        }
        if (done) {
          // A clean end with no data frame = empty result (e.g. no matches in a sport).
          await recordCall(SOURCE, Date.now() - started, null);
          return new Uint8Array(0);
        }
        if (buf.length > 4_000_000) throw new SourceError(SOURCE, "Odpowiedź przekracza 4 MB");
      }
    } catch (e) {
      if (e instanceof DeadlineError) throw e;
      const msg = e instanceof Error ? (e.name === "AbortError" ? "Przekroczono czas odpowiedzi" : e.message) : String(e);
      await recordCall(SOURCE, 0, msg);
      if (e instanceof SourceError && e.status && e.status < 500 && e.status !== 429) throw e;
      if (attempt < 2) {
        logger.warn("betclic retry", { method, attempt, error: msg });
        await sleep(2 ** attempt * 800 + Math.random() * 300);
        return call(method, payload, attempt + 1);
      }
      throw e instanceof SourceError ? e : new SourceError(SOURCE, msg);
    } finally {
      clearTimeout(timer);
    }
  });
}

// ───────────────────────────── listing ─────────────────────────────

async function listDay(sport: Sport, date: string): Promise<BcMatch[]> {
  const slug = BETCLIC_SPORT[sport];
  if (!slug) return [];
  const key = `${SOURCE}:list:${slug}|${date}`;
  const hit = await kvGet<{ matches: BcMatch[] }>(key);
  if (hit && Array.isArray(hit.value.matches)) return hit.value.matches;
  const out: BcMatch[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const frame = await call(
      "MatchService/GetMatchesBySportWithNotifications",
      concat([encodeStringField(1, slug), encodeStringField(2, "pl"), encodeVarintField(4, page * PAGE), encodeVarintField(5, PAGE)]),
    );
    const ms = parseMatchList(frame);
    out.push(...ms.filter((m) => warsawDate(m.startTime) === date));
    // The listing is ordered by start time: stop once we are past the day.
    if (ms.length < PAGE || ms.some((m) => warsawDate(m.startTime) > date)) break;
  }
  const unique = [...new Map(out.map((m) => [m.id, m])).values()];
  await kvSet(key, { matches: unique }, LIST_TTL_SEC);
  return unique;
}

async function listAll(date: string, sports: Sport[]) {
  const res: Array<{ sport: Sport; m: BcMatch }> = [];
  const errors: string[] = [];
  for (const sport of sports) {
    try {
      for (const m of await listDay(sport, date)) res.push({ sport, m });
    } catch (e) {
      if (e instanceof DeadlineError) throw e;
      errors.push(`${sport}: ${e instanceof Error ? e.message : e}`);
    }
  }
  if (!res.length && errors.length) throw new SourceError(SOURCE, errors.join("; "));
  if (errors.length) logger.warn("betclic listing partial", { errors });
  return res;
}

function toEvent(sport: Sport, m: BcMatch, asOf: Date): NormalizedEvent | null {
  const t = teamsOf(m);
  if (!t) return null;
  const comp = m.competition ?? "Betclic";
  const tid = (i: 0 | 1, name: string) => `bc-t${m.teams[i]?.id ?? normName(name).replace(/\s+/g, "-")}`;
  return {
    source: SOURCE,
    sourceEventId: m.id,
    sport,
    competition: {
      id: `bc-${m.competitionId ?? normName(comp).replace(/\s+/g, "-")}`,
      name: comp,
      country: m.countryCode,
      tier: null,
      isFriendly: /towarzysk|friendl|sparing/i.test(comp),
    },
    home: { id: tid(0, t.home), name: t.home },
    away: { id: tid(1, t.away), name: t.away },
    startTime: m.startTime,
    status: new Date(m.startTime) <= asOf ? "live" : "scheduled",
  };
}

// ───────────────────────────── providers ─────────────────────────────

export const betclicCalendar: CalendarProvider = {
  info: betclicInfo,
  async fetchEvents(date, sports, asOf) {
    const list = await listAll(date, sports);
    return list.map(({ sport, m }) => toEvent(sport, m, asOf)).filter((e): e is NormalizedEvent => e != null);
  },
  async health() {
    try {
      const frame = await call(
        "MatchService/GetMatchesBySportWithNotifications",
        concat([encodeStringField(1, "football"), encodeStringField(2, "pl"), encodeVarintField(4, 0), encodeVarintField(5, 5)]),
      );
      const n = parseMatchList(frame).length;
      return n ? { ok: true, detail: `Oferta Betclic PL odpowiada (${n} meczów w próbce)` } : { ok: false, detail: "Odpowiedź bez meczów — format mógł się zmienić" };
    } catch (e) {
      return { ok: false, detail: e instanceof Error ? e.message : String(e) };
    }
  },
};

function buildOdds(sport: Sport, frame: Uint8Array, listed: BcMatch | null, readAt: Date): OddsEvent | null {
  const { match, markets } = parseMatchDetail(frame);
  const m = match ?? listed;
  if (!m) return null;
  const t = teamsOf(m);
  if (!t) return null;
  // Betclic carries no per-price timestamp: the price is the live offer at the
  // moment we read it, so the read time is the honest "last update".
  const lastUpdate = readAt.toISOString();
  return {
    source: SOURCE,
    sourceEventId: m.id,
    sport,
    league: m.competition ?? "",
    home: t.home,
    away: t.away,
    startTime: m.startTime,
    quotes: mapMarkets(sport, t.home, t.away, markets).map((q) => ({ ...q, bookmaker: "betclic" as const, lastUpdate })),
  };
}

const detailCall = (id: string) => call("MatchService/GetMatchWithNotification", concat([encodeVarintField(1, BigInt(id)), encodeStringField(2, "pl")]));

/** A match's full offer, read from the cache when it is at most 25 minutes old; `readAt` is when Betclic served it. */
async function detail(id: string): Promise<{ frame: Uint8Array; readAt: Date }> {
  const key = `${SOURCE}:detail:${id}`;
  const hit = await kvGet<{ b64: string; at: string }>(key);
  if (hit && typeof hit.value.b64 === "string") return { frame: new Uint8Array(Buffer.from(hit.value.b64, "base64")), readAt: new Date(hit.value.at) };
  const frame = await detailCall(id);
  const readAt = new Date();
  await kvSet(key, { b64: Buffer.from(frame).toString("base64"), at: readAt.toISOString() }, DETAIL_TTL_SEC);
  return { frame, readAt };
}

export const betclicOdds: OddsProvider = {
  info: betclicInfo,
  async fetchOdds(date, sports, asOf) {
    const upcoming = (await listAll(date, sports)).filter(({ m }) => new Date(m.startTime) > asOf);
    const out: OddsEvent[] = [];
    let failed = 0;
    let outOfTime = false;
    await Promise.all(
      upcoming.map(async ({ sport, m }) => {
        try {
          const d = await detail(m.id);
          const oe = buildOdds(sport, d.frame, m, d.readAt);
          if (oe && oe.quotes.length) out.push(oe);
        } catch (e) {
          if (e instanceof DeadlineError) outOfTime = true;
          else failed++;
        }
      }),
    );
    if (outOfTime) throw new DeadlineError();
    if (failed) logger.warn("betclic odds partial", { failed, total: upcoming.length });
    if (!out.length && failed) throw new SourceError(SOURCE, `Nie udało się pobrać kursów (${failed} błędów)`);
    return out;
  },
  async fetchEventOdds(sourceEventId, asOf) {
    // Re-checks before kick-off want the live price, not a cached one.
    const frame = await detailCall(sourceEventId);
    const slug = sportSlug(frame);
    const sport = (Object.keys(BETCLIC_SPORT) as Sport[]).find((k) => BETCLIC_SPORT[k] === slug);
    return sport ? buildOdds(sport, frame, null, asOf) : null;
  },
  health: betclicCalendar.health,
};
