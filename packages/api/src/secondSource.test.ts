import { describe, expect, it } from "vitest";

import type { EspnGame } from "./espn/parse";
import { confirmFinal, needsSecondSource, toSecondSource } from "./secondSource";
import type { ApiMatchup } from "./validation";

const NOW = new Date("2026-10-13T08:00:00Z");
const minutesBeforeNow = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);

const makeTeam = (id: string, isHome: "0" | "1", score: number) =>
  ({
    hasPossession: "0",
    id,
    inRedZone: "0",
    isHome,
    passDefenseRank: 1,
    passOffenseRank: 1,
    rushDefenseRank: 1,
    rushOffenseRank: 1,
    score,
    spread: 0,
  }) as ApiMatchup["team"][number];

const makeGame = (overrides: Partial<ApiMatchup> & { home?: number; visitor?: number } = {}): ApiMatchup => {
  const { home = 38, visitor = 20, ...rest } = overrides;

  return {
    gameSecondsRemaining: 68,
    kickoff: minutesBeforeNow(400),
    quarter: "4th Quarter",
    quarterTimeRemaining: "1:08",
    status: "INPROG",
    team: [makeTeam("NYG", "0", visitor), makeTeam("DAL", "1", home)],
    ...rest,
  };
};

const makeEspnGame = (overrides: Partial<EspnGame> & { awayScore?: number; homeScore?: number } = {}): EspnGame => {
  const { awayScore = 20, homeScore = 38, ...rest } = overrides;

  return {
    away: { espnTeamId: "19", score: awayScore, shortName: "NYG" },
    completed: true,
    eventId: "1",
    home: { espnTeamId: "6", score: homeScore, shortName: "DAL" },
    period: 4,
    state: "post",
    ...rest,
  };
};

const dbGame = { GameHomeScore: 38, GameVisitorScore: 20 };

describe("toSecondSource", () => {
  it("returns the ESPN score of the game with the same home and visitor codes", () => {
    const other = makeEspnGame({ awayScore: 3, homeScore: 7 });

    other.home.shortName = "PHI";

    expect(toSecondSource([other, makeEspnGame()], "DAL", "NYG")).toEqual({
      completed: true,
      homeScore: 38,
      visitorScore: 20,
    });
  });

  it("returns null when ESPN has no such game or was unavailable", () => {
    expect(toSecondSource([makeEspnGame()], "DAL", "PHI")).toBeNull();
    expect(toSecondSource([makeEspnGame()], "NYG", "DAL")).toBeNull();
    expect(toSecondSource([], "DAL", "NYG")).toBeNull();
    expect(toSecondSource(null, "DAL", "NYG")).toBeNull();
  });

  it("is not completed when ESPN's game is post without its completed flag", () => {
    expect(toSecondSource([makeEspnGame({ completed: false })], "DAL", "NYG")?.completed).toBe(false);
  });

  it("is not completed while the ESPN game is live", () => {
    expect(toSecondSource([makeEspnGame({ completed: true, state: "in" })], "DAL", "NYG")?.completed).toBe(false);
  });
});

describe("needsSecondSource", () => {
  it("is true for an in-progress game 150 minutes or more after kickoff", () => {
    expect(needsSecondSource(makeGame({ kickoff: minutesBeforeNow(150) }), dbGame, NOW)).toBe(true);
    expect(needsSecondSource(makeGame({ kickoff: minutesBeforeNow(149) }), dbGame, NOW)).toBe(false);
  });

  it("is true when a feed score is lower than the stored score", () => {
    const early = { kickoff: minutesBeforeNow(60) };

    expect(needsSecondSource(makeGame({ ...early, home: 0, visitor: 20 }), dbGame, NOW)).toBe(true);
    expect(needsSecondSource(makeGame({ ...early, home: 38, visitor: 19 }), dbGame, NOW)).toBe(true);
    expect(needsSecondSource(makeGame({ ...early, home: 41, visitor: 20 }), dbGame, NOW)).toBe(false);
  });

  it("is true for a tied final but not for a tied game in progress", () => {
    const early = { kickoff: minutesBeforeNow(200) };

    expect(needsSecondSource(makeGame({ ...early, home: 23, status: "FINAL", visitor: 23 }), dbGame, NOW)).toBe(true);
    expect(needsSecondSource(makeGame({ home: 40, status: "FINAL", visitor: 20 }), dbGame, NOW)).toBe(false);
  });

  it("is false for a normal game in progress", () => {
    expect(needsSecondSource(makeGame({ kickoff: minutesBeforeNow(90) }), dbGame, NOW)).toBe(false);
  });
});

describe("confirmFinal", () => {
  it("turns the frozen 38-20 snapshot into the final the feed would send once ESPN confirms", () => {
    const confirmed = confirmFinal(makeGame(), { completed: true, homeScore: 38, visitorScore: 20 });

    expect(confirmed.status).toBe("FINAL");
    expect(confirmed.gameSecondsRemaining).toBe(0);
    expect(confirmed).not.toHaveProperty("quarter");
    expect(confirmed).not.toHaveProperty("quarterTimeRemaining");
    expect(confirmed.team.map((team) => team.score)).toEqual([20, 38]);
  });

  it("does not mutate the game it was given", () => {
    const game = makeGame();

    confirmFinal(game, { completed: true, homeScore: 38, visitorScore: 20 });

    expect(game.status).toBe("INPROG");
    expect(game.quarter).toBe("4th Quarter");
  });

  it("leaves the game alone when the frozen snapshot is not the final score (10-10 vs 10-13)", () => {
    const game = makeGame({ gameSecondsRemaining: 26, home: 10, visitor: 10 });

    expect(confirmFinal(game, { completed: true, homeScore: 13, visitorScore: 10 })).toBe(game);
  });

  it("leaves the game alone when ESPN does not say the game is completed", () => {
    const game = makeGame();

    expect(confirmFinal(game, { completed: false, homeScore: 38, visitorScore: 20 })).toBe(game);
  });

  it("leaves the game alone without a second source or when the feed is not in progress", () => {
    const game = makeGame();
    const final = makeGame({ status: "FINAL" });

    expect(confirmFinal(game, null)).toBe(game);
    expect(confirmFinal(final, { completed: true, homeScore: 38, visitorScore: 20 })).toBe(final);
  });
});
