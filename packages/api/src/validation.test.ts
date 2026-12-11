import { type } from "arktype";
import { describe, expect, it } from "vitest";

import { EntireSeasonResponseSchema, SingleWeekResponseSchema } from "./validation";

const makeTeam = (id: string, isHome: "0" | "1") => ({
  hasPossession: "0",
  id,
  inRedZone: "0",
  isHome,
  passDefenseRank: "1",
  passOffenseRank: "1",
  rushDefenseRank: "1",
  rushOffenseRank: "1",
  score: "10",
  spread: "-3",
});

const makeMatchup = (quarter?: string) => ({
  gameSecondsRemaining: "900",
  kickoff: "1790000000",
  status: "INPROG",
  team: [makeTeam("BUF", "0"), makeTeam("LAR", "1")],
  ...(quarter === undefined ? {} : { quarter }),
});

const parseWeek = (matchup: unknown) =>
  SingleWeekResponseSchema({ encoding: "utf-8", nflSchedule: { matchup: [matchup], week: "5" }, version: "1.0" });

describe("quarter normalization", () => {
  it.each(["1st Quarter", "2nd Quarter", "Half Time", "3rd Quarter", "4th Quarter", "Overtime"])(
    "accepts the canonical label %s",
    (label) => {
      const result = parseWeek(makeMatchup(label));

      expect(result instanceof type.errors).toBe(false);
      expect(
        (result as { nflSchedule: { matchup: Array<{ quarter?: string }> } }).nflSchedule.matchup[0]?.quarter,
      ).toBe(label);
    },
  );

  it.each([
    ["5th Quarter", "Overtime"],
    ["Halftime", "Half Time"],
    ["", ""],
  ])("maps %j to %j", (label, expected) => {
    const result = parseWeek(makeMatchup(label));

    expect(result instanceof type.errors).toBe(false);
    expect((result as { nflSchedule: { matchup: Array<{ quarter?: string }> } }).nflSchedule.matchup[0]?.quarter).toBe(
      expected,
    );
  });

  it("still rejects an unknown label", () => {
    expect(parseWeek(makeMatchup("6th Quarter")) instanceof type.errors).toBe(true);
    expect(parseWeek(makeMatchup("End of Quarter")) instanceof type.errors).toBe(true);
  });

  it("applies the same normalization to the entire-season schema", () => {
    const result = EntireSeasonResponseSchema({
      encoding: "utf-8",
      fullNflSchedule: { nflSchedule: [{ matchup: [makeMatchup("5th Quarter")], week: "5" }] },
      version: "1.0",
    });

    expect(result instanceof type.errors).toBe(false);
  });
});
