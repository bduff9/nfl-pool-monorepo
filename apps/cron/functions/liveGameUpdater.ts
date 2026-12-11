import { getSingleWeekFromApi } from "@nfl-pool-monorepo/api/src";
import { fetchEspnLiveGames } from "@nfl-pool-monorepo/api/src/espn/fetch";
import type { EspnGame } from "@nfl-pool-monorepo/api/src/espn/parse";
import { updateDBGame, updateSpreads } from "@nfl-pool-monorepo/api/src/mutations/game";
import { getArticlesForWeek } from "@nfl-pool-monorepo/api/src/newsArticles";
import { lockLatePaymentUsers } from "@nfl-pool-monorepo/api/src/payment";
import { needsSecondSource, toSecondSource } from "@nfl-pool-monorepo/api/src/secondSource";
import { parseTeamsFromApi } from "@nfl-pool-monorepo/api/src/utils";
import {
  updateBestPlacementOverall,
  updateBestPlacementWeekly,
} from "@nfl-pool-monorepo/db/src/mutations/bestPlacement";
import { updateOverallMV } from "@nfl-pool-monorepo/db/src/mutations/overallMv";
import { updateAllPayouts } from "@nfl-pool-monorepo/db/src/mutations/payment";
import { updateMissedPicks } from "@nfl-pool-monorepo/db/src/mutations/pick";
import { updateSurvivorMV } from "@nfl-pool-monorepo/db/src/mutations/survivorMv";
import { markEmptySurvivorPicksAsDead } from "@nfl-pool-monorepo/db/src/mutations/survivorPick";
import { setSystemValue } from "@nfl-pool-monorepo/db/src/mutations/systemValue";
import { updateTeamData } from "@nfl-pool-monorepo/db/src/mutations/team";
import { updateWeeklyMV } from "@nfl-pool-monorepo/db/src/mutations/weeklyMv";
import { checkDBIfUpdatesNeeded, getDbGameFromApi, hasUnfinishedGames } from "@nfl-pool-monorepo/db/src/queries/game";
import { getSystemYear, hasSystemValue } from "@nfl-pool-monorepo/db/src/queries/systemValue";
import { getTeamsFromDB } from "@nfl-pool-monorepo/db/src/queries/team";
import { getCurrentWeek } from "@nfl-pool-monorepo/db/src/queries/week";
import {
  sendWeekEndedNotifications,
  sendWeeklyEmails,
  sendWeekStartedNotifications,
} from "@nfl-pool-monorepo/transactional/src/alerts";
import { sendPicksAutoSubmittedNotifications } from "@nfl-pool-monorepo/transactional/src/picksAutoSubmitted";
import { sendSurvivorEliminatedNotifications } from "@nfl-pool-monorepo/transactional/src/survivorEliminated";
import type { Handler } from "aws-lambda";

/**
 * Week-end work (payouts, notifications, late-payment locks) only ran when the API showed
 * the last game flipping to Final, so a failure mid-block skipped it forever. Gating on a
 * durable flag makes it retriable: any later run that sees every game Final picks the
 * block back up until it completes.
 */
const finalizeWeekIfNeeded = async (week: number): Promise<void> => {
  const finalizedFlag = `Finalized-${await getSystemYear()}-${week}`;

  if (await hasSystemValue(finalizedFlag)) {
    return;
  }

  if (await hasUnfinishedGames(week)) {
    return;
  }

  console.log(`Finalizing week ${week}...`);

  await updateAllPayouts(week);
  await sendWeekEndedNotifications(week);
  // Articles are the same for every recipient, so fetch them once instead of per user
  await sendWeeklyEmails(week, await getArticlesForWeek(week));
  await lockLatePaymentUsers(week);
  await setSystemValue(finalizedFlag, "1");

  console.log(`Week ${week} finalized!`);
};

/**
 * The standings (weekly, overall and survivor views, best placements) used to be refreshed only at the end of
 * the invocation that saw a game flip to Final, so a run that died after the game row was written left them stale
 * until another game finished. For the last game of a week the next run would then finalize it, paying out and
 * emailing from stale standings. A durable flag, set when a game flips to Final and cleared only after all the
 * updates succeed, makes the refresh retriable, and it runs before every finalize so a week is never finalized on
 * stale standings.
 */
const refreshStandingsIfNeeded = async (week: number): Promise<void> => {
  const staleFlag = `StandingsStale-${await getSystemYear()}-${week}`;

  if (!(await hasSystemValue(staleFlag))) {
    return;
  }

  await updateWeeklyMV(week);
  await updateOverallMV(week);
  await updateSurvivorMV(week);
  await updateBestPlacementWeekly(week);
  await updateBestPlacementOverall(week);
  await setSystemValue(staleFlag, "0");
};

const refreshStandingsAndFinalizeWeek = async (week: number): Promise<void> => {
  await refreshStandingsIfNeeded(week);
  await finalizeWeekIfNeeded(week);
};

// fallow-ignore-next-line complexity -- per-game orchestration hub; the notification sends mirror the existing week-started pattern
export const handler: Handler<never, void> = async (_event, _context) => {
  const timeStamp = new Date().toISOString();

  console.log(`Executing live game updater at ${timeStamp}...`);

  const currentWeek = await getCurrentWeek();
  const needUpdates = await checkDBIfUpdatesNeeded(currentWeek);

  if (!needUpdates) {
    console.log("No games need to be updated, exiting...");

    await refreshStandingsAndFinalizeWeek(currentWeek);

    return;
  }

  const games = await getSingleWeekFromApi(currentWeek);
  const now = new Date();

  if (games.length === 0) {
    console.log("No games found from API, check earlier errors in loading them.  Exiting...");

    await refreshStandingsAndFinalizeWeek(currentWeek);

    return;
  }

  const teams = await getTeamsFromDB();
  // ESPN is only a second witness for what the feed says, so it is fetched at most once per run, and only when
  // some game needs it. Any failure resolves to null: ESPN being down must never fail the run.
  let espnGames: Promise<EspnGame[] | null> | undefined;
  const getEspnGames = (): Promise<EspnGame[] | null> => {
    espnGames ??= fetchEspnLiveGames().catch((error: unknown) => {
      console.error("Failed to load ESPN games for the second source, continuing without it", { error });

      return null;
    });

    return espnGames;
  };

  for (const game of games) {
    try {
      const kickoff = game.kickoff;

      for (const team of game.team) {
        const teamID = teams[team.id];

        if (teamID === undefined) {
          throw new Error(`Team ${team.id} from API not found in DB`);
        }

        // react-doctor-disable-next-line async-await-in-loop -- team updates for this game are sequential DB writes, not independent work
        await updateTeamData(teamID, team, currentWeek);
      }

      if (now < kickoff || game.status === "SCHED") {
        await updateSpreads(currentWeek, game);

        continue;
      }

      const [homeTeam, visitingTeam] = parseTeamsFromApi(game.team);
      let dbGame = await getDbGameFromApi(currentWeek, homeTeam.id, visitingTeam.id);
      const oldStatus = dbGame.GameStatus;

      if (oldStatus === "Pregame") {
        const autoFilledPicks = await updateMissedPicks(dbGame);
        await sendPicksAutoSubmittedNotifications(currentWeek, autoFilledPicks);

        if (dbGame.GameNumber === 1) {
          const startedFlag = `Started-${await getSystemYear()}-${currentWeek}`;

          if (!(await hasSystemValue(startedFlag))) {
            // The database work goes first because it is safe to repeat (a second run finds the same players,
            // rewrites the same deletions and returns the same ids), so a run that dies here is simply redone.
            // The flag is still set before any message is sent so a repeated or overlapping run cannot send
            // the notifications twice.
            const eliminatedUserIDs = await markEmptySurvivorPicksAsDead(currentWeek);
            await updateSurvivorMV(currentWeek);
            await setSystemValue(startedFlag, "1");
            await sendWeekStartedNotifications(currentWeek);
            await sendSurvivorEliminatedNotifications(currentWeek, eliminatedUserIDs);
          }
        }
      }

      const secondSource = needsSecondSource(game, dbGame, now)
        ? toSecondSource(await getEspnGames(), homeTeam.id, visitingTeam.id)
        : undefined;
      const { eliminatedUserIDs, ...updatedGame } = await updateDBGame(game, dbGame, secondSource);
      dbGame = updatedGame;

      if (dbGame.GameStatus === "Final" && oldStatus !== dbGame.GameStatus) {
        // Set before anything else so a run that dies after this point still gets its standings refreshed
        await setSystemValue(`StandingsStale-${await getSystemYear()}-${currentWeek}`, "1");
        await sendSurvivorEliminatedNotifications(currentWeek, eliminatedUserIDs);
      }
    } catch (error) {
      console.error("Failed to process game update, continuing with remaining games", { error, game });
    }
  }

  await refreshStandingsAndFinalizeWeek(currentWeek);

  console.log("Live game updater function ran!", new Date().toISOString());
};
