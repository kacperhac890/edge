import { describe, expect, it } from "vitest";
import { matchEvent, participantSimilarity, type MatchSubject } from "@/server/providers/matching";

const T = "2026-12-12T13:00:00.000Z";
const at = (min: number) => new Date(Date.parse(T) + min * 60000).toISOString();
const ev = (home: string, away: string, extra: Partial<MatchSubject> = {}): MatchSubject => ({ home, away, startTime: T, ...extra });

describe("participant names", () => {
  // Pairs observed on real Betclic ↔ Flashscore events.
  it.each([
    ["Sheffield United", "Sheffield Utd"],
    ["Hiroshima Dragonflies", "Hiroshima D."],
    ["Mikawa Sea Horses", "SeaHorses Mikawa"],
    ["Palangos Olimpas", "BC Olimpas Palanga"],
    ["TM Tønder", "Tonder"],
    ["Olimpija Ljubljana", "HK Olimpija"],
    ["Inchon City Corporation", "Incheon City"],
    ["Węgry K.", "Hungary W"],
    ["Bayern Monachium", "Bayern Munich"],
    ["Katarina Kuzmova", "Kuzmova K."],
    ["Gyeong Seo Lee", "Lee G. S."],
    ["POT Iraklis", "Iraklis 1908"],
    ["La Rochelle", "Stade Rochelais"],
    ["Neftochimik", "Neftohimic Burgas"],
    ["Prairie View Panthers", "Prairie View A&M"],
  ])("%s ≈ %s", (a, b) => {
    expect(participantSimilarity(a, b, /^[A-Z][a-z]+ [A-Z][a-z]+$/.test(a) && /[A-Z]\.$/.test(b))).toBeGreaterThanOrEqual(0.85);
  });

  it.each([
    ["Real Madrid", "Real Sociedad"],
    ["Plunges Olimpas", "Palangos Olimpas"],
    ["Manchester United", "Manchester City"],
    ["Vasas Akademia", "Vasas Csata"],
  ])("%s ≠ %s", (a, b) => {
    expect(participantSimilarity(a, b)).toBeLessThan(0.6);
  });

  it("same surname with a different initial is not the same player", () => {
    expect(participantSimilarity("Karolina Pliskova", "Pliskova Ka.", true)).toBeGreaterThanOrEqual(0.9);
    expect(participantSimilarity("Kristyna Pliskova", "Pliskova Kr.", true)).toBeGreaterThanOrEqual(0.9);
    expect(participantSimilarity("Kristyna Pliskova", "Pliskova Ka.", true)).toBeLessThan(0.55);
    expect(participantSimilarity("Karolina Pliskova", "Pliskova Kr.", true)).toBeLessThan(0.55);
  });
});

describe("matchEvent", () => {
  it("links on time + both participants, with evidence", () => {
    const d = matchEvent(ev("Stoholm Handbold", "TM Tønder", { country: "DK" }), [ev("Stoholm", "Tonder", { country: "Denmark" }), ev("Skive", "Aarhus")]);
    expect(d.status).toBe("matched");
    if (d.status === "matched") {
      expect(d.evidence.timeDeltaMin).toBe(0);
      expect(d.evidence.country).toBe("match");
      expect(d.confidence).toBeGreaterThan(0.9);
    }
  });

  it("refuses a men's match for a women's event", () => {
    const d = matchEvent(ev("Juventus K.", "Como K.", { competition: "Serie A K." }), [ev("Juventus", "Como", { competition: "ITALY: Serie A" })]);
    expect(d.status).toBe("not_found");
  });

  it("refuses a youth or reserve side", () => {
    expect(matchEvent(ev("Hoffenheim", "Mainz"), [ev("Hoffenheim II", "Mainz II")]).status).toBe("not_found");
    expect(matchEvent(ev("Benfica", "Porto"), [ev("Benfica U19", "Porto U19")]).status).toBe("not_found");
  });

  it("refuses when kick-off times are far apart", () => {
    expect(matchEvent(ev("Arsenal", "Chelsea"), [{ ...ev("Arsenal", "Chelsea"), startTime: at(240) }]).status).toBe("not_found");
  });

  it("detects home/away reversed between providers", () => {
    const d = matchEvent(ev("Arsenal", "Chelsea"), [ev("Chelsea", "Arsenal")]);
    expect(d.status).toBe("matched");
    if (d.status === "matched") expect(d.evidence.swapped).toBe(true);
  });

  it("does not assign data when two candidates are equally plausible", () => {
    const d = matchEvent(ev("Olimpas", "Rytas"), [ev("Plunges Olimpas", "Rytas"), ev("Palanga Olimpas", "Rytas")]);
    expect(d.status === "ambiguous" || d.status === "not_found").toBe(true);
  });

  it("one weak name passes only with an exact other name and exact time", () => {
    expect(matchEvent(ev("ASV Arhus", "Amager VK", { country: "DK" }), [ev("ASV Elite", "Amager", { country: "Denmark" })]).status).toBe("matched");
    expect(matchEvent(ev("ASV Arhus", "Amager VK"), [{ ...ev("ASV Elite", "Amager"), startTime: at(45) }]).status).toBe("not_found");
  });

  it("national teams in Polish match English names", () => {
    const d = matchEvent(ev("Węgry K.", "Rumunia K.", { competition: "Mistrzostwa Europy K." }), [ev("Hungary W", "Romania W", { competition: "EUROPE: EHF Euro Women" })]);
    expect(d.status).toBe("matched");
  });
});
