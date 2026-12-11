import type { getDbGameFromApi } from "@nfl-pool-monorepo/db/src/queries/game";
import { differenceInMinutes } from "date-fns";

import type { EspnGame } from "./espn/parse";
import { agreesOnScore, parseTeamsFromApi } from "./utils";
import type { ApiMatchup } from "./validation";

/** What ESPN reports for the same game. Used only to confirm what the official feed says; never written to the database. */
export type SecondSourceScore = { completed: boolean; homeScore: number; visitorScore: number };

type StoredScores = Pick<Awaited<ReturnType<typeof getDbGameFromApi>>, "GameHomeScore" | "GameVisitorScore">;

/**
 * A game still marked in progress this long after kickoff may really be over: the feed freezes on its last
 * snapshot after stand-alone night games instead of saying FINAL, and the longest games run about 3.5 hours.
 */
const MINUTES_UNTIL_GAME_MAY_BE_OVER = 150;

export const toSecondSource = (
  espnGames: EspnGame[] | null,
  homeShortName: string,
  visitorShortName: string,
): SecondSourceScore | null => {
  const espnGame = espnGames?.find(
    (game) => game.home.shortName === homeShortName && game.away.shortName === visitorShortName,
  );

  if (!espnGame) {
    return null;
  }

  return {
    // ESPN uses state "post" for postponed and cancelled games too, so require its own completion flag as well
    completed: espnGame.completed && espnGame.state === "post",
    homeScore: espnGame.home.score,
    visitorScore: espnGame.away.score,
  };
};

/** Whether asking ESPN could change what we do with this game, so quiet runs never call ESPN at all. */
export const needsSecondSource = (game: ApiMatchup, dbGame: StoredScores, now: Date): boolean => {
  const [homeTeam, visitingTeam] = parseTeamsFromApi(game.team);

  if (game.status === "INPROG" && differenceInMinutes(now, game.kickoff) >= MINUTES_UNTIL_GAME_MAY_BE_OVER) {
    return true;
  }

  if (homeTeam.score < dbGame.GameHomeScore || visitingTeam.score < dbGame.GameVisitorScore) {
    return true;
  }

  return game.status === "FINAL" && homeTeam.score === visitingTeam.score;
};

/**
 * When the feed is stuck on an in-game snapshot but ESPN says the game is complete with the very same score,
 * returns the game as the feed would send it once final. The scores always come from the feed; ESPN only
 * vouches that the frozen snapshot is the final one.
 */
export const confirmFinal = (game: ApiMatchup, secondSource: SecondSourceScore | null): ApiMatchup => {
  if (game.status !== "INPROG" || !secondSource?.completed || !agreesOnScore(game, secondSource)) {
    return game;
  }

  const { quarter: _quarter, quarterTimeRemaining: _quarterTimeRemaining, ...rest } = game;

  return { ...rest, gameSecondsRemaining: 0, status: "FINAL" };
};
