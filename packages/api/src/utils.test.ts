import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SecondSourceScore } from "./secondSource";
import { agreesOnScore, getGameStatusFromAPI, parseTeamsFromApi, validateAPIData } from "./utils";
import type { ApiMatchup, ApiTeam } from "./validation";

describe("getGameStatusFromAPI", () => {
  it("returns 'Pregame' for SCHED status", () => {
    expect(getGameStatusFromAPI({ status: "SCHED" })).toBe("Pregame");
  });

  it("returns 'Final' for FINAL status", () => {
    expect(getGameStatusFromAPI({ status: "FINAL" })).toBe("Final");
  });

  it("returns the quarter string for INPROG with quarter set", () => {
    expect(getGameStatusFromAPI({ quarter: "1st Quarter", status: "INPROG" })).toBe("1st Quarter");
    expect(getGameStatusFromAPI({ quarter: "2nd Quarter", status: "INPROG" })).toBe("2nd Quarter");
    expect(getGameStatusFromAPI({ quarter: "Half Time", status: "INPROG" })).toBe("Half Time");
    expect(getGameStatusFromAPI({ quarter: "3rd Quarter", status: "INPROG" })).toBe("3rd Quarter");
    expect(getGameStatusFromAPI({ quarter: "4th Quarter", status: "INPROG" })).toBe("4th Quarter");
    expect(getGameStatusFromAPI({ quarter: "Overtime", status: "INPROG" })).toBe("Overtime");
  });

  it("returns 'Invalid' for INPROG without a quarter", () => {
    expect(getGameStatusFromAPI({ status: "INPROG" })).toBe("Invalid");
  });

  it("returns 'Pregame' for SCHED regardless of quarter", () => {
    expect(getGameStatusFromAPI({ quarter: "2nd Quarter", status: "SCHED" })).toBe("Pregame");
  });

  it("returns 'Final' for FINAL regardless of quarter", () => {
    expect(getGameStatusFromAPI({ quarter: "4th Quarter", status: "FINAL" })).toBe("Final");
  });

  it("returns the quarter value when status is missing but quarter exists", () => {
    expect(getGameStatusFromAPI({ quarter: "3rd Quarter" } as Pick<ApiMatchup, "quarter" | "status">)).toBe(
      "3rd Quarter",
    );
  });
});

describe("parseTeamsFromApi", () => {
  const makeTeam = (isHome: "0" | "1", id: string): ApiTeam =>
    ({
      hasPossession: "0",
      id,
      inRedZone: "0",
      isHome,
      passDefenseRank: 1,
      passOffenseRank: 1,
      rushDefenseRank: 1,
      rushOffenseRank: 1,
      score: 0,
      spread: 0,
    }) as unknown as ApiTeam;

  it("returns [home, visitor] from a two-team array", () => {
    const visitor = makeTeam("0", "NYG");
    const home = makeTeam("1", "DAL");
    const [h, v] = parseTeamsFromApi([visitor, home]);
    expect(h.id).toBe("DAL");
    expect(v.id).toBe("NYG");
  });

  it("works regardless of array order", () => {
    const home = makeTeam("1", "PHI");
    const visitor = makeTeam("0", "WAS");
    const [h, v] = parseTeamsFromApi([home, visitor]);
    expect(h.id).toBe("PHI");
    expect(v.id).toBe("WAS");
  });

  it("throws when no home team is present", () => {
    const visitor1 = makeTeam("0", "NYG");
    const visitor2 = makeTeam("0", "DAL");
    expect(() => parseTeamsFromApi([visitor1, visitor2])).toThrow();
  });

  it("throws when no visitor team is present", () => {
    const home1 = makeTeam("1", "NYG");
    const home2 = makeTeam("1", "DAL");
    expect(() => parseTeamsFromApi([home1, home2])).toThrow();
  });

  it("throws for an empty array", () => {
    expect(() => parseTeamsFromApi([])).toThrow();
  });
});

describe("validateAPIData", () => {
  const NOW = new Date("2026-10-13T08:00:00Z");
  const hoursBeforeNow = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000);

  const makeTeam = (id: string, isHome: "0" | "1", score: number) =>
    ({ hasPossession: "0", id, inRedZone: "0", isHome, score, spread: 0 }) as unknown as ApiTeam;

  const makeFeedGame = (
    overrides: Partial<ApiMatchup> & { home?: number; noQuarter?: boolean; visitor?: number } = {},
  ): ApiMatchup => {
    const { home = 20, noQuarter = false, visitor = 17, ...rest } = overrides;
    const quarter = noQuarter ? {} : { quarter: "4th Quarter" as const };

    return {
      gameSecondsRemaining: 600,
      kickoff: hoursBeforeNow(3),
      ...quarter,
      quarterTimeRemaining: "10:00",
      status: "INPROG",
      team: [makeTeam("NYG", "0", visitor), makeTeam("DAL", "1", home)],
      ...rest,
    };
  };

  const makeStored = (overrides: Record<string, unknown> = {}) =>
    ({
      GameHomeScore: 20,
      GameID: 501,
      GameStatus: "4th Quarter",
      GameTimeLeftInSeconds: 900,
      GameVisitorScore: 17,
      GameWeek: 5,
      ...overrides,
    }) as Parameters<typeof validateAPIData>[1];

  const espn = (homeScore: number, visitorScore: number, completed = true): SecondSourceScore => ({
    completed,
    homeScore,
    visitorScore,
  });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("agreesOnScore requires both scores to match", () => {
    const game = makeFeedGame({ home: 38, visitor: 20 });

    expect(agreesOnScore(game, espn(38, 20))).toBe(true);
    expect(agreesOnScore(game, espn(38, 21))).toBe(false);
    expect(agreesOnScore(game, espn(35, 20))).toBe(false);
  });

  it("accepts an ordinary forward update", () => {
    expect(validateAPIData(makeFeedGame({ home: 23 }), makeStored())).toBe(true);
  });

  it("rejects an in-progress game with no usable quarter inside the window", () => {
    const game = makeFeedGame({ quarter: "" as never });

    expect(validateAPIData(game, makeStored())).toBe(false);
    expect(console.error).toHaveBeenCalled();
  });

  it("rejects the Invalid status even when a second source agrees", () => {
    const game = makeFeedGame({ noQuarter: true });

    expect(validateAPIData(game, makeStored(), espn(20, 17))).toBe(false);
  });

  it("rejects a score that dropped from the stored one when there is no second source", () => {
    const game = makeFeedGame({ home: 0, status: "FINAL", visitor: 0 });

    expect(validateAPIData(game, makeStored({ GameHomeScore: 31, GameStatus: "Final" }))).toBe(false);
  });

  it("rejects a score drop when ESPN disagrees with the feed (feed 0, stored 31, ESPN 31)", () => {
    const game = makeFeedGame({ home: 0, noQuarter: true, status: "FINAL", visitor: 17 });

    expect(validateAPIData(game, makeStored({ GameHomeScore: 31, GameStatus: "Final" }), espn(31, 17))).toBe(false);
  });

  it("accepts an overturned touchdown when ESPN reports the same lower score (feed 27, stored 33, ESPN 27)", () => {
    const game = makeFeedGame({ gameSecondsRemaining: 0, home: 27, noQuarter: true, status: "FINAL", visitor: 24 });
    const stored = makeStored({
      GameHomeScore: 33,
      GameStatus: "Final",
      GameTimeLeftInSeconds: 0,
      GameVisitorScore: 24,
    });

    expect(validateAPIData(game, stored, espn(27, 24))).toBe(true);
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining("confirmed"), expect.anything());
  });

  it("accepts a visitor score correction that ESPN confirms", () => {
    const game = makeFeedGame({ gameSecondsRemaining: 0, home: 20, noQuarter: true, status: "FINAL", visitor: 14 });
    const stored = makeStored({ GameStatus: "Final", GameTimeLeftInSeconds: 0, GameVisitorScore: 17 });

    expect(validateAPIData(game, stored, espn(20, 14))).toBe(true);
  });

  describe("tied finals", () => {
    const tied = () =>
      makeFeedGame({ gameSecondsRemaining: 0, home: 23, noQuarter: true, status: "FINAL", visitor: 23 });
    const stored = () => makeStored({ GameHomeScore: 23, GameStatus: "Overtime", GameVisitorScore: 23 });

    it("rejects without a second source", () => {
      expect(validateAPIData(tied(), stored())).toBe(false);
    });

    it("accepts when ESPN says the game is completed with the same score", () => {
      expect(validateAPIData(tied(), stored(), espn(23, 23))).toBe(true);
    });

    it("rejects when ESPN does not say the game is completed", () => {
      expect(validateAPIData(tied(), stored(), espn(23, 23, false))).toBe(false);
    });

    it("rejects when ESPN has a different score", () => {
      expect(validateAPIData(tied(), stored(), espn(23, 20))).toBe(false);
    });
  });

  it("still rejects an earlier quarter than stored when a second source agrees (Final stored, feed 1st Quarter)", () => {
    const game = makeFeedGame({ gameSecondsRemaining: 900, quarter: "1st Quarter" });
    const stored = makeStored({ GameStatus: "Final", GameTimeLeftInSeconds: 0 });

    expect(validateAPIData(game, stored, espn(20, 17))).toBe(false);
  });

  it("still rejects more time left than stored when a second source agrees (1303 stored, 1800 in feed)", () => {
    const game = makeFeedGame({ gameSecondsRemaining: 1800, quarter: "3rd Quarter" });
    const stored = makeStored({ GameStatus: "3rd Quarter", GameTimeLeftInSeconds: 1303 });

    expect(validateAPIData(game, stored, espn(20, 17))).toBe(false);
  });

  it("skips every check 10 hours after kickoff, exactly as before", () => {
    const game = makeFeedGame({
      home: 0,
      kickoff: hoursBeforeNow(10),
      noQuarter: true,
      status: "FINAL",
      visitor: 0,
    });

    expect(validateAPIData(game, makeStored({ GameHomeScore: 31, GameStatus: "Final" }))).toBe(true);
    expect(validateAPIData(makeFeedGame({ kickoff: hoursBeforeNow(10), noQuarter: true }), makeStored())).toBe(true);
  });
});
