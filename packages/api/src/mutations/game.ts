import type { DB, Games } from "@nfl-pool-monorepo/db/src";
import { db } from "@nfl-pool-monorepo/db/src/kysely";
import { markWrongSurvivorPicksAsDead } from "@nfl-pool-monorepo/db/src/mutations/survivorPick";
import { getDbGameFromApi } from "@nfl-pool-monorepo/db/src/queries/game";
import { getTeamFromDB, getTeamsFromDB } from "@nfl-pool-monorepo/db/src/queries/team";
import { ADMIN_USER } from "@nfl-pool-monorepo/utils/constants";
import type { Selectable, Transaction, UpdateObject } from "kysely";

import { confirmFinal, type SecondSourceScore } from "../secondSource";
import { getGameStatusFromAPI, parseTeamsFromApi, updateTeamDataByShortName, validateAPIData } from "../utils";
import type { ApiMatchup, NFLWeekArray } from "../validation";

export const populateGames = async (trx: Transaction<DB>, newSeason: NFLWeekArray): Promise<void> => {
  const teams = await getTeamsFromDB();

  for (const { matchup: games, week } of newSeason) {
    if (!games) {
      continue;
    }

    console.log(`Week ${week}: ${games.length} games`);

    for (let i = 0; i < games.length; i++) {
      const gameObj = games[i];

      if (!gameObj) {
        console.error(`Game ${i} is missing!`);
        continue;
      }

      // Create and save this game
      const gameNumber = i + 1;
      const gameID = week * 100 + gameNumber;
      const [hTeamData, vTeamData] = parseTeamsFromApi(gameObj.team);
      const homeTeamID = teams[hTeamData.id];
      const visitorTeamID = teams[vTeamData.id];

      if (!homeTeamID || !visitorTeamID) {
        console.error(`Game ${i} has missing team data!`, hTeamData, vTeamData);
        continue;
      }

      // react-doctor-disable-next-line async-await-in-loop -- these writes share one transaction connection (trx); mysql2 processes queries on a connection sequentially, so Promise.all here would not run them concurrently
      await trx
        .insertInto("Games")
        .values({
          GameAdded: new Date(),
          GameAddedBy: ADMIN_USER,
          GameHomeScore: 0,
          GameID: gameID,
          GameKickoff: gameObj.kickoff,
          GameNumber: gameNumber,
          GameStatus: "Pregame",
          GameTimeLeftInSeconds: gameObj.gameSecondsRemaining,
          GameUpdated: new Date(),
          GameUpdatedBy: ADMIN_USER,
          GameVisitorScore: 0,
          GameWeek: week,
          HomeTeamID: homeTeamID,
          VisitorTeamID: visitorTeamID,
        })
        .executeTakeFirstOrThrow();

      // Update home team data
      // react-doctor-disable-next-line async-await-in-loop -- shares the same trx connection as above
      await updateTeamDataByShortName(hTeamData.id, hTeamData, week, trx);

      // Update visiting team data
      // react-doctor-disable-next-line async-await-in-loop -- shares the same trx connection as above
      await updateTeamDataByShortName(vTeamData.id, vTeamData, week, trx);
    }
  }
};

export const updateDBGame = async (
  feedGame: ApiMatchup,
  dbGame: Awaited<ReturnType<typeof getDbGameFromApi>>,
  secondSource?: SecondSourceScore | null,
): Promise<Awaited<ReturnType<typeof getDbGameFromApi>> & { eliminatedUserIDs: Array<number> }> => {
  // The feed can freeze on its last in-game snapshot instead of saying FINAL. When the second source says the game
  // is complete with this exact score, treat the snapshot as the final it is. Every number still comes from the feed.
  const game = confirmFinal(feedGame, secondSource ?? null);

  if (game !== feedGame) {
    console.log("Second source confirmed final for a game the feed still shows in progress: ", {
      gameID: dbGame.GameID,
      week: dbGame.GameWeek,
    });
  }

  const [homeTeam, visitingTeam] = parseTeamsFromApi(game.team);
  const homeTeamID = dbGame.HomeTeamID;
  const visitingTeamID = dbGame.VisitorTeamID;
  const apiUpdateIsValid = validateAPIData(game, dbGame, secondSource);

  if (!apiUpdateIsValid) {
    console.error("Invalid API data found, skipping all DB updates...");

    return { ...dbGame, eliminatedUserIDs: [] };
  }

  const updatedGame: UpdateObject<DB, "Games", "Games"> = {
    GameHomeScore: homeTeam.score,
    GameStatus: getGameStatusFromAPI(game),
    GameTimeLeftInQuarter: game.quarterTimeRemaining ?? "",
    GameTimeLeftInSeconds: +game.gameSecondsRemaining,
    GameVisitorScore: visitingTeam.score,
  };

  if (homeTeam.hasPossession === "1") {
    updatedGame.GameHasPossession = homeTeamID;
  } else if (visitingTeam.hasPossession === "1") {
    updatedGame.GameHasPossession = visitingTeamID;
  } else {
    updatedGame.GameHasPossession = null;
  }

  if (homeTeam.inRedZone === "1") {
    updatedGame.GameInRedzone = homeTeamID;
  } else if (visitingTeam.inRedZone === "1") {
    updatedGame.GameInRedzone = visitingTeamID;
  } else {
    updatedGame.GameInRedzone = null;
  }

  let losingTeamIDs: number[] = [];

  if (updatedGame.GameStatus === "Final") {
    if (homeTeam.score > visitingTeam.score) {
      updatedGame.WinnerTeamID = homeTeamID;
      losingTeamIDs = [visitingTeamID];
    } else if (homeTeam.score < visitingTeam.score) {
      updatedGame.WinnerTeamID = visitingTeamID;
      losingTeamIDs = [homeTeamID];
    } else {
      const tieTeam = await getTeamFromDB("TIE");

      updatedGame.WinnerTeamID = tieTeam.TeamID;
      losingTeamIDs = [homeTeamID, visitingTeamID];
    }
  }

  updatedGame.GameUpdated = new Date();
  updatedGame.GameUpdatedBy = ADMIN_USER;

  const eliminatedUserIDs: Array<number> = [];

  await db.transaction().execute(async (trx) => {
    for (const losingTeamID of losingTeamIDs) {
      // react-doctor-disable-next-line async-await-in-loop -- these updates share one transaction connection (trx); mysql2 processes queries on a connection sequentially, so Promise.all here would not run them concurrently
      const userIDs = await markWrongSurvivorPicksAsDead(dbGame.GameWeek, losingTeamID, trx);
      eliminatedUserIDs.push(...userIDs);
    }

    await trx.updateTable("Games").set(updatedGame).where("GameID", "=", dbGame.GameID).executeTakeFirstOrThrow();
  });

  return db
    .selectFrom("Games as g")
    .innerJoin("Teams as ht", "g.HomeTeamID", "ht.TeamID")
    .innerJoin("Teams as vt", "g.VisitorTeamID", "vt.TeamID")
    .select([
      "g.GameID",
      "g.GameWeek",
      "g.GameNumber",
      "g.GameStatus",
      "g.HomeTeamID",
      "g.VisitorTeamID",
      "g.GameHomeScore",
      "g.GameVisitorScore",
      "g.GameTimeLeftInSeconds",
    ])
    .where("g.GameID", "=", dbGame.GameID)
    .executeTakeFirstOrThrow()
    .then((game) => ({ ...game, eliminatedUserIDs }));
};

export const updateSpreads = async (week: number, apiGame: ApiMatchup): Promise<void> => {
  const { kickoff, team } = apiGame;
  const [homeTeam, visitingTeam] = parseTeamsFromApi(team);
  const game = await getDbGameFromApi(week, homeTeam.id, visitingTeam.id);

  await db
    .updateTable("Games")
    .set({
      GameHomeSpread: homeTeam.spread.toString(),
      GameKickoff: kickoff,
      GameUpdated: new Date(),
      GameUpdatedBy: ADMIN_USER,
      GameVisitorSpread: visitingTeam.spread.toString(),
    })
    .where("GameID", "=", game.GameID)
    .executeTakeFirstOrThrow();
};

type ManualGameUpdate = {
  gameID: number;
  homeScore: number;
  status: Selectable<Games>["GameStatus"];
  updatedBy: string;
  visitorScore: number;
};

/**
 * Commissioner override: sets a game's score and status by hand and derives the winner,
 * for cases where the upstream API is wrong or stuck. MVs are refreshed by the caller.
 */
export const manuallyUpdateGame = async ({
  gameID,
  homeScore,
  status,
  updatedBy,
  visitorScore,
}: ManualGameUpdate): Promise<void> => {
  await db.transaction().execute(async (trx) => {
    const game = await trx
      .selectFrom("Games")
      .select(["GameID", "HomeTeamID", "VisitorTeamID"])
      .where("GameID", "=", gameID)
      .executeTakeFirstOrThrow();

    const winnerTeamID =
      status === "Final" && homeScore !== visitorScore
        ? homeScore > visitorScore
          ? game.HomeTeamID
          : game.VisitorTeamID
        : null;

    await trx
      .updateTable("Games")
      .set({
        GameHomeScore: homeScore,
        GameStatus: status,
        GameUpdated: new Date(),
        GameUpdatedBy: updatedBy,
        GameVisitorScore: visitorScore,
        WinnerTeamID: winnerTeamID,
      })
      .where("GameID", "=", gameID)
      .executeTakeFirstOrThrow();
  });
};
