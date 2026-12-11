import { beforeEach, describe, expect, it, vi } from "vitest";

const getSystemYear = vi.fn();
const fetchWithRetry = vi.fn();
const executeTakeFirstOrThrow = vi.fn();
const values = vi.fn();

vi.mock("@nfl-pool-monorepo/db/src/queries/systemValue", () => ({ getSystemYear }));
vi.mock("@nfl-pool-monorepo/db/src/kysely", () => ({
  db: { insertInto: vi.fn(() => ({ values: values.mockReturnValue({ executeTakeFirstOrThrow }) })) },
}));
vi.mock("./fetchWithRetry", () => ({ fetchWithRetry }));

const { getEntireSeasonFromApi, getSingleWeekFromApi } = await import("./index");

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

const makeMatchup = (away: string, home: string, quarter = "2nd Quarter") => ({
  gameSecondsRemaining: "900",
  kickoff: "1790000000",
  quarter,
  status: "INPROG",
  team: [makeTeam(away, "0"), makeTeam(home, "1")],
});

const respondWith = (body: unknown) => {
  fetchWithRetry.mockResolvedValue({ json: () => Promise.resolve(body), ok: true });
};

const weekBody = (matchup: unknown[]) => ({ encoding: "utf-8", nflSchedule: { matchup, week: "5" }, version: "1.0" });

describe("getSingleWeekFromApi", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    getSystemYear.mockReset().mockResolvedValue(2026);
    fetchWithRetry.mockReset();
    executeTakeFirstOrThrow.mockReset().mockResolvedValue(undefined);
    values.mockClear();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  it("returns every valid matchup and logs the one that fails validation", async () => {
    respondWith(
      weekBody([makeMatchup("BUF", "LAR"), makeMatchup("DAL", "PHI", "6th Quarter"), makeMatchup("GBP", "CHI", "")]),
    );

    const games = await getSingleWeekFromApi(5, 2026);

    expect(games.map((game) => game.team.map((team) => team.id))).toEqual([
      ["BUF", "LAR"],
      ["GBP", "CHI"],
    ]);
    expect(console.error).toHaveBeenCalledTimes(1);
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining("matchup"),
      expect.objectContaining({ error: expect.any(String), matchupIndex: 1, week: 5, year: 2026 }),
    );
  });

  it("stores only the valid matchups in the ApiCalls row", async () => {
    respondWith(weekBody([makeMatchup("BUF", "LAR"), makeMatchup("DAL", "PHI", "6th Quarter")]));

    await getSingleWeekFromApi(5, 2026);

    const stored = JSON.parse(values.mock.calls[0]?.[0].ApiCallResponse);

    expect(stored.nflSchedule.matchup).toHaveLength(1);
    expect(stored.nflSchedule.week).toBe(5);
    expect(stored.encoding).toBe("utf-8");
    expect(values.mock.calls[0]?.[0]).toMatchObject({ ApiCallWeek: 5, ApiCallYear: 2026 });
  });

  it("returns an empty list when no matchup is valid", async () => {
    respondWith(weekBody([makeMatchup("BUF", "LAR", "6th Quarter"), { nope: true }]));

    expect(await getSingleWeekFromApi(5, 2026)).toEqual([]);
    expect(console.error).toHaveBeenCalledTimes(2);
  });

  it("returns an empty list when the envelope itself is invalid", async () => {
    respondWith({ encoding: "utf-8", nflSchedule: { week: "5" }, version: "2.0" });

    expect(await getSingleWeekFromApi(5, 2026)).toEqual([]);
  });

  it("accepts the object-instead-of-array shape the feed uses for the super bowl", async () => {
    respondWith(weekBody(makeMatchup("BUF", "LAR") as unknown as unknown[]));

    expect(await getSingleWeekFromApi(5, 2026)).toHaveLength(1);
  });
});

describe("getEntireSeasonFromApi", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    fetchWithRetry.mockReset();
    executeTakeFirstOrThrow.mockReset().mockResolvedValue(undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  it("stays all-or-nothing: one bad matchup returns an empty schedule", async () => {
    respondWith({
      encoding: "utf-8",
      fullNflSchedule: {
        nflSchedule: [{ matchup: [makeMatchup("BUF", "LAR"), makeMatchup("DAL", "PHI", "6th Quarter")], week: "1" }],
      },
      version: "1.0",
    });

    expect(await getEntireSeasonFromApi(2026)).toEqual([]);
  });
});
