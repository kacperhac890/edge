import { describe, expect, it } from "vitest";
import {
  concat,
  decode,
  encodeStringField,
  encodeVarintField,
  grpcFrame,
  isoDate,
  mapMarkets,
  parseMatchDetail,
  parseMatchList,
  readFrames,
  type BcMarket,
} from "@/server/providers/betclic-proto";

// Minimal protobuf writers for fixtures shaped like Betclic's responses.
const msg = (field: number, ...parts: Uint8Array[]) => {
  const body = concat(parts);
  return concat([varint((field << 3) | 2), varint(body.length), body]);
};
function varint(n: number) {
  const out: number[] = [];
  while (n > 0x7f) {
    out.push((n & 0x7f) | 0x80);
    n >>>= 7;
  }
  out.push(n);
  return Uint8Array.from(out);
}
const dbl = (field: number, v: number) => {
  const tag = varint((field << 3) | 1);
  const b = new Uint8Array(tag.length + 8);
  b.set(tag);
  new DataView(b.buffer).setFloat64(tag.length, v, true);
  return b;
};
const sel = (name: string, price: number, open = 1) => concat([encodeStringField(10, name), dbl(12, price), encodeVarintField(7, open)]);
const match = (id: bigint, name: string, date: string, extra: Uint8Array[] = []) =>
  concat([
    encodeVarintField(1, id),
    encodeStringField(2, name),
    encodeStringField(3, date),
    msg(8, encodeVarintField(1, 77), encodeStringField(2, "Ekstraklasa"), msg(3, encodeStringField(1, "football")), encodeStringField(5, "PL")),
    msg(12, encodeVarintField(1, 0), encodeVarintField(2, 5438), encodeStringField(3, "Wisła Płock")),
    msg(12, encodeVarintField(1, 0), encodeVarintField(2, 5439), encodeStringField(3, "Raków Częstochowa")),
    ...extra,
  ]);

describe("betclic wire format", () => {
  it("frames: encodes and splits gRPC-web frames, ignoring a partial tail", () => {
    const a = grpcFrame(Uint8Array.from([1, 2, 3]));
    const b = grpcFrame(Uint8Array.from([9]));
    const frames = readFrames(concat([a, b, b.subarray(0, 3)]));
    expect(frames).toHaveLength(2);
    expect([...frames[0].data]).toEqual([1, 2, 3]);
  });

  it("keeps 53+-bit match ids exact", () => {
    const f = decode(encodeVarintField(1, BigInt("1298898857521152")));
    expect(String(f.get(1)?.[0])).toBe("1298898857521152");
  });

  it("parses a listing: id, teams with contestant ids, competition, 7-digit timestamps", () => {
    const listing = msg(1, msg(3, match(BigInt("1298898857521152"), "Wisła Płock - Raków Częstochowa", "2026-12-11T17:00:00.0000000Z")));
    const [m] = parseMatchList(listing);
    expect(m).toMatchObject({
      id: "1298898857521152",
      startTime: "2026-12-11T17:00:00.000Z",
      competition: "Ekstraklasa",
      competitionId: "77",
      countryCode: "PL",
      teams: [
        { id: "5438", name: "Wisła Płock" },
        { id: "5439", name: "Raków Częstochowa" },
      ],
    });
    expect(isoDate("2026-12-11T19:45:00.1234567Z")).toBe("2026-12-11T19:45:00.123Z");
  });

  it("parses markets from both selection layouts and the per-selection open flag", () => {
    const winner = msg(3, encodeStringField(2, "Wynik meczu (z wyłączeniem dogrywki)"), msg(16, sel("Wisła Płock", 2.1)), msg(16, sel("Remis ", 3.4)), msg(16, sel("Raków Częstochowa", 3.3, 0)));
    const totals = msg(3, encodeStringField(2, "Gole Powyżej/Poniżej"), msg(10, msg(1, msg(1, sel("Powyżej 2,5", 1.9)), msg(1, sel("Poniżej 2,5", 1.85)))));
    const detail = msg(1, msg(1, match(BigInt(1), "Wisła Płock - Raków Częstochowa", "2026-12-11T17:00:00.0000000Z", [msg(11, winner, totals)])));
    const { match: m, markets } = parseMatchDetail(detail);
    expect(m?.id).toBe("1");
    expect(markets.map((x) => x.name)).toEqual(["Wynik meczu (z wyłączeniem dogrywki)", "Gole Powyżej/Poniżej"]);
    expect(markets[0].selections[2]).toEqual({ name: "Raków Częstochowa", price: 3.3, open: false });
    expect(markets[1].selections.map((s) => s.name)).toEqual(["Powyżej 2,5", "Poniżej 2,5"]);
  });
});

describe("betclic market mapping (Polish names)", () => {
  const H = "Wisła Płock";
  const A = "Raków Częstochowa";
  const mk = (name: string, sels: Array<[string, number, boolean?]>, open = true): BcMarket => ({
    name,
    open,
    selections: sels.map(([n, price, o]) => ({ name: n, price, open: o ?? true })),
  });

  it("football: regulation 1X2, double chance, totals with comma lines, BTTS", () => {
    const q = mapMarkets("football", H, A, [
      mk("Wynik meczu (z wyłączeniem dogrywki)", [[H, 2.1], ["Remis", 3.4], [A, 3.3, false]]),
      mk("Podwójna Szansa", [[`${H} lub remis`, 1.3], [`${H} lub ${A}`, 1.33], [`Remis lub ${A}`, 1.65]]),
      mk("Gole Powyżej/Poniżej", [["Powyżej 2,5", 1.9], ["Poniżej 2,5", 1.85]]),
      mk("Oba zespoły strzelą gola", [["Tak", 1.7], ["Nie", 2.05]]),
    ]);
    const key = (x: (typeof q)[number]) => `${x.market}:${x.selection}:${x.line}@${x.price}${x.available ? "" : "!"}`;
    expect(q.map(key)).toEqual([
      "match_winner:home:null@2.1",
      "match_winner:draw:null@3.4",
      "match_winner:away:null@3.3!",
      "double_chance:home_draw:null@1.3",
      "double_chance:home_away:null@1.33",
      "double_chance:draw_away:null@1.65",
      "total:over:2.5@1.9",
      "total:under:2.5@1.85",
      "btts:yes:null@1.7",
      "btts:no:null@2.05",
    ]);
  });

  it("a suspended market makes every selection unavailable", () => {
    const q = mapMarkets("football", H, A, [mk("Oba zespoły strzelą gola", [["Tak", 1.7], ["Nie", 2.05]], false)]);
    expect(q.every((x) => !x.available)).toBe(true);
  });

  it("basketball: two-way winner and handicap lines with mixed separators", () => {
    const q = mapMarkets("basketball", "Roanne", "Pau-Orthez", [
      mk("Zwycięzca meczu", [["Roanne", 1.25], ["Pau-Orthez", 3.8]]),
      mk("Wynik handicap", [["Roanne -18,5", 1.9], ["Pau-Orthez +18.5", 1.9]]),
      mk("Wynik meczu", [["Roanne", 1.3], ["Remis", 15], ["Pau-Orthez", 4]]), // three-way: not the 2-way market
    ]);
    expect(q).toEqual([
      { market: "match_winner", selection: "home", line: null, price: 1.25, available: true },
      { market: "match_winner", selection: "away", line: null, price: 3.8, available: true },
      { market: "handicap", selection: "home", line: -18.5, price: 1.9, available: true },
      { market: "handicap", selection: "away", line: 18.5, price: 1.9, available: true },
    ]);
  });

  it("never guesses: ambiguous, European handicap, unknown teams and plain 'Wynik meczu' in football are dropped", () => {
    expect(
      mapMarkets("football", H, A, [
        mk("Wynik meczu", [[H, 2], ["Remis", 3], [A, 3]]), // could include extra time — need the explicit regulation market
        mk("Handicap", [[`${H} -1`, 3.1], [`Remis (${H} -1)`, 3.6], [`${A} +1`, 1.9]]),
        mk("Wynik meczu (z wyłączeniem dogrywki)", [["Legia", 2], ["Remis", 3], [A, 3]]),
        mk("Gole Powyżej/Poniżej", [["Powyżej 2,5", 1.9], ["Powyżej 2,5", 2.4]]), // flattened sub-markets
        mk("Liczba rzutów rożnych", [["Powyżej 9,5", 1.9]]),
      ]),
    ).toEqual([]);
  });

  it("hockey: regulation 3-way only; the OT-inclusive winner is not a 3-way market", () => {
    const q = mapMarkets("hockey", "IPK", "Kiekko-Espoo", [
      mk("Zwycięzca meczu", [["IPK", 1.6], ["Kiekko-Espoo", 2.3]]),
      mk("Wynik meczu (z wyłączeniem dogrywki)", [["IPK", 2.0], ["Remis", 4.2], ["Kiekko-Espoo", 3.0]]),
    ]);
    expect(q.map((x) => `${x.selection}@${x.price}`)).toEqual(["home@2", "draw@4.2", "away@3"]);
  });

  it("handball: draw-no-bet", () => {
    const q = mapMarkets("handball", "Kielce", "Płock", [mk("Remis nie ma zakładu", [["Kielce", 1.22], ["Płock", 4.1]])]);
    expect(q.map((x) => `${x.market}:${x.selection}`)).toEqual(["draw_no_bet:home", "draw_no_bet:away"]);
  });
});
