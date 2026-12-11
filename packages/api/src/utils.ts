/*******************************************************************************
 * NFL Confidence Pool BE - the backend implementation of an NFL confidence pool.
 * Copyright (C) 2015-present Brian Duffey
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see {http://www.gnu.org/licenses/}.
 * Home: https://asitewithnoname.com/
 */
import type { DB, Games } from "@nfl-pool-monorepo/db/src";
import { db } from "@nfl-pool-monorepo/db/src/kysely";
import type { getDbGameFromApi } from "@nfl-pool-monorepo/db/src/queries/game";
import { ADMIN_USER } from "@nfl-pool-monorepo/utils/constants";
import { differenceInHours } from "date-fns";
import type { Selectable, Transaction } from "kysely";

import type { SecondSourceScore } from "./secondSource";
import type { ApiMatchup, ApiTeam } from "./validation";

export const getGameStatusFromAPI = (game: Pick<ApiMatchup, "quarter" | "status">): Selectable<Games>["GameStatus"] => {
  if (game.status === "SCHED") return "Pregame";

  if (game.status === "FINAL") return "Final";

  if (game.quarter) return game.quarter;

  return "Invalid";
};

/**
 * Get home and visitor teams from API matchup
 * @param teams The matchup from API
 * @throws Error if API matchup does not have 1 home team (isHome === '1') and 1 visiting team (isHome === '0')
 * @returns [Home team, Visiting team]
 */
export const parseTeamsFromApi = (teams: Array<ApiTeam>): [ApiTeam, ApiTeam] => {
  const [visitor, home] = teams.reduce(
    (found, team) => {
      found[+team.isHome] = team;

      return found;
    },
    [null, null] as [ApiTeam | null, ApiTeam | null],
  );

  if (!visitor || !home) {
    throw new Error(`Missing visitor or home from API: ${teams}`);
  }

  return [home, visitor];
};

export const updateTeamDataByShortName = async (
  teamShortName: string,
  team: ApiTeam,
  week: number,
  trx?: Transaction<DB>,
): Promise<void> => {
  const currentData = await (trx ?? db)
    .selectFrom("Teams")
    .select(["TeamPassOffenseRank", "TeamPassDefenseRank", "TeamRushOffenseRank", "TeamRushDefenseRank", "TeamByeWeek"])
    .where("TeamShortName", "=", teamShortName)
    .executeTakeFirstOrThrow();
  const byeWeek = !currentData.TeamByeWeek || currentData.TeamByeWeek === week ? week + 1 : currentData.TeamByeWeek;

  await (trx ?? db)
    .updateTable("Teams")
    .set({
      TeamByeWeek: byeWeek,
      TeamPassDefenseRank: team.passDefenseRank || currentData.TeamPassDefenseRank,
      TeamPassOffenseRank: team.passOffenseRank || currentData.TeamPassOffenseRank,
      TeamRushDefenseRank: team.rushDefenseRank || currentData.TeamRushDefenseRank,
      TeamRushOffenseRank: team.rushOffenseRank || currentData.TeamRushOffenseRank,
      TeamUpdated: new Date(),
      TeamUpdatedBy: ADMIN_USER,
    })
    .where("TeamShortName", "=", teamShortName)
    .executeTakeFirstOrThrow();
};

export const agreesOnScore = (game: ApiMatchup, secondSource: SecondSourceScore): boolean => {
  const [homeTeam, visitingTeam] = parseTeamsFromApi(game.team);

  return homeTeam.score === secondSource.homeScore && visitingTeam.score === secondSource.visitorScore;
};

/**
 * One team's score check: a score that is not lower than the stored one is valid, a lower one is accepted only when
 * the second source agrees with the feed, and is rejected otherwise. `details` is what gets logged.
 */
const isScoreValid = (
  label: "Home" | "Visitor",
  scoreAPI: number,
  scoreDB: number,
  details: Record<string, unknown>,
  secondSourceAgrees: boolean,
): boolean => {
  if (scoreAPI < scoreDB) {
    if (!secondSourceAgrees) {
      console.error(`${label} score is less than what we had previously: `, details);

      return false;
    }

    console.log(`${label} score is less than what we had previously, but the second source confirmed it: `, details);
  }

  console.log(`${label} score from API seems valid: `, details);

  return true;
};

/**
 * Decides whether a feed update is safe to write. The feed glitches per game (stale or reset snapshots), so
 * regressions are rejected until HOURS_TO_WAIT after kickoff. A second source (ESPN) can only vouch for what the
 * feed itself says: it lets a lower score or a tied final through when it reports the same score, and it never
 * overrides a quarter or clock regression.
 */
export const validateAPIData = (
  game: ApiMatchup,
  dbGame: Awaited<ReturnType<typeof getDbGameFromApi>>,
  secondSource?: SecondSourceScore | null,
): boolean => {
  const QUARTER_ORDER = [
    "Pregame",
    "1st Quarter",
    "2nd Quarter",
    "Half Time",
    "3rd Quarter",
    "4th Quarter",
    "Overtime",
    "Final",
    "Invalid",
  ] as const;
  const HOURS_TO_WAIT = 10;
  const kickoff = game.kickoff;
  const hoursSinceKickoff = differenceInHours(new Date(), kickoff);
  const [homeTeam, visitingTeam] = parseTeamsFromApi(game.team);

  if (hoursSinceKickoff >= HOURS_TO_WAIT) {
    console.log("Game is outside of waiting period, skip validation...", {
      HOURS_TO_WAIT,
      homeTeam,
      hoursSinceKickoff,
      kickoff,
      visitingTeam,
    });

    return true;
  }

  const quarterDB = dbGame.GameStatus;
  const quarterAPI = getGameStatusFromAPI(game);

  // Writing "Invalid" would trap the game: it sorts after "Final" in QUARTER_ORDER, so every later real quarter
  // would look like a regression until the cutoff above.
  if (quarterAPI === "Invalid") {
    console.error("API game has no usable quarter, skipping update: ", {
      hoursSinceKickoff,
      kickoff,
      quarter: game.quarter,
      status: game.status,
    });

    return false;
  }

  const secondSourceAgrees = secondSource ? agreesOnScore(game, secondSource) : false;
  const homeScoreDB = dbGame.GameHomeScore;
  const homeScoreAPI = +homeTeam.score;

  if (!isScoreValid("Home", homeScoreAPI, homeScoreDB, { homeScoreAPI, homeScoreDB, homeTeam }, secondSourceAgrees)) {
    return false;
  }

  const visitorScoreDB = dbGame.GameVisitorScore;
  const visitorScoreAPI = +visitingTeam.score;

  if (
    !isScoreValid(
      "Visitor",
      visitorScoreAPI,
      visitorScoreDB,
      { visitingTeam, visitorScoreAPI, visitorScoreDB },
      secondSourceAgrees,
    )
  ) {
    return false;
  }

  if (quarterAPI === "Final" && homeScoreAPI === visitorScoreAPI && !(secondSource?.completed && secondSourceAgrees)) {
    console.error(`End score is tied at ${homeScoreAPI}-${visitorScoreAPI}, mistake? `, {
      HOURS_TO_WAIT,
      homeScoreAPI,
      hoursSinceKickoff,
      kickoff,
      quarterAPI,
      visitorScoreAPI,
    });

    return false;
  }

  const quarterIndexDB = QUARTER_ORDER.indexOf(quarterDB);
  const quarterIndexAPI = QUARTER_ORDER.indexOf(quarterAPI);

  if (quarterIndexAPI === quarterIndexDB) {
    const timeLeftDB = dbGame.GameTimeLeftInSeconds;
    const timeLeftAPI = +game.gameSecondsRemaining;

    if (timeLeftAPI > timeLeftDB) {
      console.error("Time left is greater in API than what we had in DB: ", {
        quarterAPI,
        quarterDB,
        timeLeftAPI,
        timeLeftDB,
      });

      return false;
    }

    console.log("Time left from API seems valid: ", {
      quarterAPI,
      quarterDB,
      timeLeftAPI,
      timeLeftDB,
    });
  } else if (quarterIndexAPI < quarterIndexDB) {
    console.error("Quarter from API is earlier than what we have in DB: ", {
      QUARTER_ORDER,
      quarterAPI,
      quarterDB,
      quarterIndexAPI,
      quarterIndexDB,
    });

    return false;
  }

  console.log("Quarter from API seems valid: ", {
    QUARTER_ORDER,
    quarterAPI,
    quarterDB,
    quarterIndexAPI,
    quarterIndexDB,
  });

  return true;
};
