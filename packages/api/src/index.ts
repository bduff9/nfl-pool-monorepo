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

import { db } from "@nfl-pool-monorepo/db/src/kysely";
import { getSystemYear } from "@nfl-pool-monorepo/db/src/queries/systemValue";
import { type } from "arktype";

import { fetchWithRetry } from "./fetchWithRetry";
import {
  type ApiMatchup,
  EntireSeasonResponseSchema,
  MatchupSchema,
  type NFLWeekArray,
  SingleWeekEnvelopeSchema,
} from "./validation";

const callApi = async (year: number, week?: number): Promise<[string, unknown]> => {
  let url = `${process.env.API_HOST}/fflnetdynamic${year}/nfl_sched.json`;

  if (week) {
    url = `${process.env.API_HOST}/fflnetdynamic${year}/nfl_sched_${week}.json`;
  }

  const response = await fetchWithRetry(url, { headers: { "User-Agent": "ASWNN-NFL Pool" } });

  if (!response.ok) {
    console.error("Error calling API", { response, url, week, year });

    throw new Error(`HTTP error! status: ${response.status}`);
  }

  return [url, await response.json()];
};

export const getEntireSeasonFromApi = async (year?: number): Promise<NFLWeekArray> => {
  if (!year) {
    year = await getSystemYear();
  }

  try {
    const [url, response] = await callApi(year);
    const result = EntireSeasonResponseSchema(response);

    if (result instanceof type.errors) {
      console.error("API returned invalid data for entire season, cannot parse", {
        error: result.summary,
        year,
      });

      return [];
    }

    try {
      await db
        .insertInto("ApiCalls")
        .values({
          ApiCallDate: new Date(),
          ApiCallResponse: JSON.stringify(result),
          ApiCallUrl: url,
          ApiCallYear: year,
        })
        .executeTakeFirstOrThrow();
    } catch (error) {
      console.error("Error creating API call record in db for entire season", {
        error,
        year,
      });
    }

    return result.fullNflSchedule.nflSchedule;
  } catch (error) {
    console.error("Unexpected error when trying to call API for entire season", {
      error,
      year,
    });

    if (error instanceof Error) {
      try {
        await db
          .insertInto("ApiCalls")
          .values({
            ApiCallDate: new Date(),
            ApiCallError: error.message,
            ApiCallUrl: "",
            ApiCallYear: year,
          })
          .executeTakeFirstOrThrow();
      } catch (error) {
        console.error("Error creating API call record in db for entire season", {
          error,
          year,
        });
      }
    }

    return [];
  }
};

export const getSingleWeekFromApi = async (week: number, year?: number): Promise<Array<ApiMatchup>> => {
  if (!year) {
    year = await getSystemYear();
  }

  try {
    const [url, response] = await callApi(year, week);
    const result = SingleWeekEnvelopeSchema(response);

    if (result instanceof type.errors) {
      console.error("API returned invalid data for week", {
        error: result.summary,
        week,
        year,
      });

      return [];
    }

    // Each matchup is validated on its own so one game the schema rejects cannot freeze the updates for the whole
    // slate. This is only safe for the live path: the entire-season fetch feeds schedule healing, where a silently
    // missing game could be mistaken for a schedule change, so it stays all-or-nothing.
    const matchups: Array<ApiMatchup> = [];

    for (const [matchupIndex, matchup] of result.nflSchedule.matchup.entries()) {
      const validated = MatchupSchema(matchup);

      if (validated instanceof type.errors) {
        console.error("API returned an invalid matchup for week, skipping it", {
          error: validated.summary,
          matchupIndex,
          week,
          year,
        });

        continue;
      }

      matchups.push(validated);
    }

    if (matchups.length === 0 && result.nflSchedule.matchup.length > 0) {
      return [];
    }

    try {
      await db
        .insertInto("ApiCalls")
        .values({
          ApiCallDate: new Date(),
          ApiCallResponse: JSON.stringify({ ...result, nflSchedule: { ...result.nflSchedule, matchup: matchups } }),
          ApiCallUrl: url,
          ApiCallWeek: week,
          ApiCallYear: year,
        })
        .executeTakeFirstOrThrow();
    } catch (error) {
      console.error("Error creating API call record in db for week", {
        error,
        week,
        year,
      });
    }

    return matchups;
  } catch (error) {
    console.error("Unexpected error when trying to call API for week", {
      error,
      week,
      year,
    });

    if (error instanceof Error) {
      try {
        await db
          .insertInto("ApiCalls")
          .values({
            ApiCallDate: new Date(),
            ApiCallError: error.message,
            ApiCallUrl: "",
            ApiCallWeek: week,
            ApiCallYear: year,
          })
          .executeTakeFirstOrThrow();
      } catch (error) {
        console.error("Error creating API call record in db for week", {
          error,
          week,
          year,
        });
      }
    }

    return [];
  }
};
