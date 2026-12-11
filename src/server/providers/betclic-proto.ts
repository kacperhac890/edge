import type { Market, Selection, Sport } from "@/lib/domain";
import { normName } from "./names";

/**
 * Betclic's web offering speaks gRPC-web with protobuf bodies and publishes no
 * .proto files. Field numbers below were read from the responses of
 * offering.begmedia.com under Polish regulation (x-bg-regulation: PL); see
 * github.com/TapsHTS/betclic-api for the original reverse-engineering.
 * Everything here is pure (no network) so it can be unit-tested.
 */

// ───────────────────────────── protobuf wire ─────────────────────────────

const B0 = BigInt(0);
const B1 = BigInt(1);
const B3 = BigInt(3);
const B7 = BigInt(7);
const B7F = BigInt(0x7f);
const B80 = BigInt(0x80);

type Value = bigint | Uint8Array | { f64: number } | { f32: number };
export type Fields = Map<number, Value[]>;

function varint(n: bigint): number[] {
  const out: number[] = [];
  let v = n;
  while (v > B7F) {
    out.push(Number((v & B7F) | B80));
    v >>= B7;
  }
  out.push(Number(v));
  return out;
}

export function encodeVarintField(field: number, value: number | bigint) {
  return Uint8Array.from([...varint(BigInt((field << 3) | 0)), ...varint(BigInt(value))]);
}

export function encodeStringField(field: number, value: string) {
  const b = new TextEncoder().encode(value);
  return Uint8Array.from([...varint(BigInt((field << 3) | 2)), ...varint(BigInt(b.length)), ...b]);
}

export function concat(parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** 5-byte gRPC-web frame header (flag 0 = data) + payload. */
export function grpcFrame(payload: Uint8Array) {
  const out = new Uint8Array(5 + payload.length);
  new DataView(out.buffer).setUint32(1, payload.length);
  out.set(payload, 5);
  return out;
}

export interface GrpcFrame {
  flags: number;
  data: Uint8Array;
}

/** Splits a (possibly partial) body into complete frames. */
export function readFrames(raw: Uint8Array): GrpcFrame[] {
  const out: GrpcFrame[] = [];
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  let p = 0;
  while (p + 5 <= raw.length) {
    const len = dv.getUint32(p + 1);
    if (p + 5 + len > raw.length) break;
    out.push({ flags: raw[p], data: raw.subarray(p + 5, p + 5 + len) });
    p += 5 + len;
  }
  return out;
}

function readVarint(b: Uint8Array, pos: number): [bigint, number] {
  let r = B0;
  let s = B0;
  while (pos < b.length) {
    const x = b[pos++];
    r |= BigInt(x & 0x7f) << s;
    if (!(x & 0x80)) break;
    s += B7;
  }
  return [r, pos];
}

export function decode(b: Uint8Array): Fields {
  const f: Fields = new Map();
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let pos = 0;
  while (pos < b.length) {
    let tag: bigint;
    [tag, pos] = readVarint(b, pos);
    const fn = Number(tag >> B3);
    const wt = Number(tag & B7);
    let v: Value;
    if (wt === 0) [v, pos] = readVarint(b, pos);
    else if (wt === 1) {
      if (pos + 8 > b.length) break;
      v = { f64: dv.getFloat64(pos, true) };
      pos += 8;
    } else if (wt === 2) {
      let len: bigint;
      [len, pos] = readVarint(b, pos);
      const l = Number(len);
      if (pos + l > b.length) break;
      v = b.subarray(pos, pos + l);
      pos += l;
    } else if (wt === 5) {
      if (pos + 4 > b.length) break;
      v = { f32: dv.getFloat32(pos, true) };
      pos += 4;
    } else break;
    const arr = f.get(fn);
    if (arr) arr.push(v);
    else f.set(fn, [v]);
  }
  return f;
}

const utf8 = new TextDecoder("utf-8", { fatal: true });
export function str(v: Value | undefined): string | null {
  if (!(v instanceof Uint8Array) || !v.length) return null;
  try {
    const s = utf8.decode(v);
    return /^[\p{L}\p{N}\p{P}\p{S}\p{Zs}]+$/u.test(s) ? s : null;
  } catch {
    return null;
  }
}
const bytes = (v: Value | undefined) => (v instanceof Uint8Array ? v : null);
const int = (v: Value | undefined) => (typeof v === "bigint" ? v : null);
const all = (f: Fields, k: number) => (f.get(k) ?? []).map(bytes).filter((x): x is Uint8Array => x != null);

// ───────────────────────────── matches ─────────────────────────────

export interface BcMatch {
  id: string;
  name: string;
  /** ISO, normalised to millisecond precision. */
  startTime: string;
  competitionId: string | null;
  competition: string | null;
  countryCode: string | null;
  teams: Array<{ id: string | null; name: string }>;
}

export function isoDate(s: string) {
  // Betclic sends 7 fractional digits ("…T19:00:00.0000000Z").
  return new Date(s.replace(/\.(\d{3})\d*Z$/, ".$1Z")).toISOString();
}

export function parseMatch(b: Uint8Array): BcMatch | null {
  const f = decode(b);
  const id = int(f.get(1)?.[0]);
  const name = (f.get(2) ?? []).map(str).find((s) => s && s.includes(" - ")) ?? str(f.get(2)?.[0]);
  const date = (f.get(3) ?? []).map(str).find((s) => s && /^\d{4}-\d\d-\d\dT/.test(s));
  if (id == null || !name || !date) return null;
  const comp = bytes(f.get(8)?.[0]);
  const cf = comp ? decode(comp) : null;
  const teams = all(f, 12).map((t) => {
    const tf = decode(t);
    // Contestant: 1 = always 0, 2 = contestant id, 3 = name, 4 = short name.
    const tid = int(tf.get(2)?.[0]);
    return { id: tid ? String(tid) : null, name: str(tf.get(3)?.[0]) ?? "" };
  });
  return {
    id: String(id),
    name,
    startTime: isoDate(date),
    competitionId: cf && int(cf.get(1)?.[0]) != null ? String(int(cf.get(1)?.[0])) : null,
    competition: cf ? str(cf.get(2)?.[0]) : null,
    countryCode: cf ? str(cf.get(5)?.[0]) : null,
    teams: teams.filter((t) => t.name),
  };
}

/** GetMatchesBySportWithNotifications → root.1[] → wrapper.3[] → match. */
export function parseMatchList(frame: Uint8Array): BcMatch[] {
  const root = decode(frame);
  return all(root, 1)
    .flatMap((w) => all(decode(w), 3))
    .map(parseMatch)
    .filter((m): m is BcMatch => m != null);
}

export interface BcSelection {
  name: string;
  price: number;
  open: boolean;
}
export interface BcMarket {
  name: string;
  open: boolean;
  selections: BcSelection[];
}

function selection(b: Uint8Array): BcSelection | null {
  const f = decode(b);
  const name = [10, 11, 2, 3].map((k) => str(f.get(k)?.[0])).find(Boolean);
  const o = f.get(12)?.[0];
  const price = o && typeof o === "object" && "f64" in o ? o.f64 : null;
  if (!name || price == null || !(price > 1 && price < 10000)) return null;
  // Field 7 = selection open for betting (0 while suspended, e.g. in play).
  return { name: name.trim(), price: Math.round(price * 100) / 100, open: int(f.get(7)?.[0]) === B1 };
}

function selections(market: Uint8Array): BcSelection[] {
  const f = decode(market);
  // A: field 16 → selections (1X2, moneyline)
  let out = all(f, 16).map(selection).filter((s): s is BcSelection => s != null);
  // B: field 10 → groups → items → selections (O/U, handicaps, double chance)
  if (!out.length)
    for (const g of all(f, 10))
      for (const item of all(decode(g), 1)) {
        const subs = all(decode(item), 1);
        for (const s of subs.length ? subs : [item]) {
          const sel = selection(s);
          if (sel) out.push(sel);
        }
      }
  // C: field 13 → sub-markets
  if (!out.length) out = all(f, 13).flatMap(selections);
  return out;
}

/** GetMatchWithNotification → root.1 → wrapper.1 → match (markets in field 11). */
export function parseMatchDetail(frame: Uint8Array): { match: BcMatch | null; markets: BcMarket[] } {
  const root = decode(frame);
  const md = all(root, 1).flatMap((w) => all(decode(w), 1))[0];
  if (!md) return { match: null, markets: [] };
  const markets: BcMarket[] = [];
  for (const w of all(decode(md), 11)) {
    const wf = decode(w);
    for (const mk of [...all(wf, 3), ...all(wf, 1)]) {
      const mf = decode(mk);
      const name = [2, 3].map((k) => str(mf.get(k)?.[0])).find((s) => s && s.length > 2);
      if (!name) continue;
      const sels = selections(mk);
      if (sels.length) markets.push({ name: name.trim(), open: int(mf.get(7)?.[0]) !== B0, selections: sels });
    }
  }
  return { match: parseMatch(md), markets };
}

/** Sport slug of a match-detail frame: match.8 (competition) → .3 (sport) → .1. */
export function sportSlug(frame: Uint8Array): string | null {
  const md = all(decode(frame), 1).flatMap((w) => all(decode(w), 1))[0];
  const comp = md ? bytes(decode(md).get(8)?.[0]) : null;
  const sp = comp ? bytes(decode(comp).get(3)?.[0]) : null;
  return sp ? str(decode(sp).get(1)?.[0]) : null;
}

// ───────────────────────────── market mapping ─────────────────────────────

export const BETCLIC_SPORT: Partial<Record<Sport, string>> = {
  football: "football",
  basketball: "basketball",
  tennis: "tennis",
  volleyball: "volleyball",
  hockey: "ice_hockey",
  handball: "handball",
  baseball: "baseball",
  rugby: "rugby_union",
  table_tennis: "table_tennis",
  badminton: "badminton",
  cricket: "cricket",
};

/** Sports whose `match_winner` is three-way (regulation time, draw possible). */
const THREE_WAY: Sport[] = ["football", "hockey", "handball", "rugby"];

/**
 * Exact Polish market names → EDGE market, per sport. Only markets whose
 * meaning matches EDGE's models are mapped; everything else (halves, player
 * props, European 3-way handicaps, OT-inclusive hockey lines…) is dropped.
 */
const NAMES: Record<Exclude<Market, "match_winner">, Partial<Record<Sport, string[]>>> = {
  double_chance: { football: ["podwójna szansa"], hockey: ["podwójna szansa"], handball: ["podwójna szansa"], rugby: ["podwójna szansa"] },
  draw_no_bet: { football: ["remis nie ma zakładu", "zakład bez remisu"], handball: ["remis nie ma zakładu", "zakład bez remisu"], rugby: ["remis nie ma zakładu", "zakład bez remisu"] },
  total: {
    football: ["gole powyżej/poniżej"],
    basketball: ["suma punktów"],
    handball: ["liczba goli", "gole powyżej/poniżej"],
    rugby: ["suma punktów"],
    volleyball: ["suma setów powyżej/poniżej"],
    table_tennis: ["suma setów powyżej/poniżej"],
    badminton: ["suma setów powyżej/poniżej"],
  },
  handicap: {
    basketball: ["wynik handicap"],
    handball: ["zwycięzca handicap"],
    rugby: ["wynik handicap"],
    volleyball: ["handicap setowy"],
    tennis: ["handicap setowy"],
    table_tennis: ["handicap setowy"],
    badminton: ["handicap setowy"],
  },
  btts: { football: ["oba zespoły strzelą gola"] },
  win_a_set: {},
};
const WINNER_3 = ["wynik meczu (z wyłączeniem dogrywki)", "wynik meczu"];
const WINNER_2 = ["zwycięzca meczu", "wynik meczu"];

export interface MappedQuote {
  market: Market;
  selection: Selection;
  line: number | null;
  price: number;
  available: boolean;
}

const lower = (s: string) => s.toLocaleLowerCase("pl-PL").replace(/\s+/g, " ").trim();
const num = (s: string) => Number(s.replace(",", "."));
const TRAIL = /\s([+-]?\d+(?:[.,]\d+)?)$/;

export function mapMarkets(sport: Sport, home: string, away: string, markets: BcMarket[]): MappedQuote[] {
  const out: MappedQuote[] = [];
  const h = normName(home);
  const a = normName(away);
  const side = (name: string): "home" | "away" | "draw" | null => {
    const n = normName(name);
    if (lower(name) === "remis") return "draw";
    if (n === h) return "home";
    if (n === a) return "away";
    return null;
  };
  const seen = new Set<string>();
  const push = (q: MappedQuote) => {
    const k = `${q.market}|${q.selection}|${q.line}`;
    if (seen.has(k)) return; // first occurrence = the main market
    seen.add(k);
    out.push(q);
  };

  for (const m of markets) {
    const name = lower(m.name);
    const names = m.selections.map((s) => lower(s.name));
    // Repeated selection names mean several sub-markets (halves/periods) were
    // flattened together — ambiguous, so never used.
    if (new Set(names).size !== names.length) continue;
    const avail = (s: BcSelection) => m.open && s.open;
    const hasDraw = names.includes("remis");

    if (WINNER_3.includes(name) || WINNER_2.includes(name)) {
      const three = THREE_WAY.includes(sport);
      if (three ? !hasDraw || m.selections.length !== 3 : hasDraw || m.selections.length !== 2) continue;
      if (three && name === "wynik meczu" && (sport === "football" || sport === "hockey")) continue; // need the explicit regulation market
      const mapped = m.selections.map((s) => ({ s, side: side(s.name) }));
      if (mapped.some((x) => !x.side)) continue;
      for (const x of mapped) push({ market: "match_winner", selection: x.side!, line: null, price: x.s.price, available: avail(x.s) });
      continue;
    }

    const market = (Object.keys(NAMES) as Array<keyof typeof NAMES>).find((k) => NAMES[k][sport]?.includes(name));
    if (!market) continue;

    if (market === "double_chance") {
      for (const s of m.selections) {
        const parts = s.name.split(/\s+lub\s+/i).map(side);
        if (parts.length !== 2) continue;
        const key = parts.join("+");
        const sel: Selection | null = key === "home+draw" ? "home_draw" : key === "draw+away" ? "draw_away" : key === "home+away" ? "home_away" : null;
        if (sel) push({ market, selection: sel, line: null, price: s.price, available: avail(s) });
      }
    } else if (market === "draw_no_bet") {
      for (const s of m.selections) {
        const sd = side(s.name);
        if (sd === "home" || sd === "away") push({ market, selection: sd, line: null, price: s.price, available: avail(s) });
      }
    } else if (market === "total") {
      for (const s of m.selections) {
        const mm = s.name.match(/^(powyżej|poniżej)\s+(\d+(?:[.,]\d+)?)$/i);
        if (mm) push({ market, selection: lower(mm[1]) === "powyżej" ? "over" : "under", line: num(mm[2]), price: s.price, available: avail(s) });
      }
    } else if (market === "handicap") {
      if (hasDraw) continue; // European three-way handicap — not modelled
      for (const s of m.selections) {
        const mm = s.name.match(TRAIL);
        if (!mm) continue;
        const sd = side(s.name.slice(0, mm.index).trim());
        if (sd === "home" || sd === "away") push({ market, selection: sd, line: num(mm[1]), price: s.price, available: avail(s) });
      }
    } else if (market === "btts") {
      for (const s of m.selections) {
        const n = lower(s.name);
        if (n === "tak" || n === "nie") push({ market, selection: n === "tak" ? "yes" : "no", line: null, price: s.price, available: avail(s) });
      }
    }
  }
  return out;
}

/** Team names: the structured contestants, else "Home - Away" from the title. */
export function teamsOf(m: BcMatch): { home: string; away: string } | null {
  if (m.teams.length === 2) return { home: m.teams[0].name, away: m.teams[1].name };
  const parts = m.name.split(" - ");
  return parts.length === 2 ? { home: parts[0].trim(), away: parts[1].trim() } : null;
}
