import { describe, expect, it } from "vitest";
import { settlePick } from "@/server/engine/settlement";
import { parseFinalResult } from "@/server/providers/flashscore-proto";

const core = (da: number, db: number, h?: number, a?: number) => `DA÷${da}¬DZ÷${db}¬DB÷${db}¬DC÷1797174000¬${h == null ? "" : `DE÷${h}¬DF÷${a}¬`}A1÷¬~`;

describe("parseFinalResult", () => {
  it("reads a finished match and swaps sides when the link was reversed", () => {
    expect(parseFinalResult("football", core(3, 3, 1, 3), [], false)).toMatchObject({ status: "finished", home: 1, away: 3, label: "1:3" });
    expect(parseFinalResult("football", core(3, 3, 1, 3), [], true)).toMatchObject({ home: 3, away: 1, label: "3:1" });
  });

  it("grades football and hockey on regulation time", () => {
    const f = parseFinalResult("football", core(3, 10, 2, 1), [[1, 0], [0, 1], [1, 0]], false)!;
    expect(f).toMatchObject({ home: 1, away: 1, label: "1:1 (2:1 po dogr.)" });
    expect(settlePick("match_winner", "home", null, f)).toBe("LOSS");
    const h = parseFinalResult("hockey", core(3, 11, 4, 3), [[1, 1], [1, 2], [1, 0], [0, 0]], true)!;
    expect(h).toMatchObject({ home: 3, away: 3, label: "3:3 (3:4 po dogr.)" });
  });

  it("keeps overtime in basketball", () => {
    expect(parseFinalResult("basketball", core(3, 10, 101, 99), [[20, 20], [25, 25]], false)).toMatchObject({ home: 101, away: 99 });
  });

  it("voids what was not played and waits for what it does not understand", () => {
    expect(settlePick("total", "under", 2.5, parseFinalResult("football", core(3, 5), [], false)!)).toBe("VOID");
    expect(settlePick("match_winner", "home", null, parseFinalResult("tennis", core(3, 8, 1, 0), [], false)!)).toBe("VOID");
    expect(parseFinalResult("football", core(2, 12, 1, 0), [], false)?.status).toBe("live");
    expect(parseFinalResult("football", core(3, 99, 1, 0), [], false)).toBeNull();
    expect(parseFinalResult("football", core(3, 10, 2, 1), [], false)).toBeNull();
    expect(parseFinalResult("football", "", [], false)).toBeNull();
  });
});
