import { createMockDb, type MockDb } from "@nfl-pool-monorepo/db/src/test-utils/mockDb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ApiMatchup, ApiTeam } from "../validation";

let mockDb: MockDb;
const markWrongSurvivorPicksAsDead = vi.fn();

vi.mock("@nfl-pool-monorepo/db/src/kysely", () => ({
  get db() {
    return mockDb;
  },
}));
vi.mock("@nfl-pool-monorepo/db/src/mutations/survivorPick", () => ({ markWrongSurvivorPicksAsDead }));
vi.mock("@nfl-pool-monorepo/db/src/queries/game", () => ({ getDbGameFromApi: vi.fn() }));
vi.mock("@nfl-pool-monorepo/db/src/queries/team", () => ({ getTeamFromDB: vi.fn(), getTeamsFromDB: vi.fn() }));

const { updateDBGame } = await import("./game");

const NOW = new Date("2026-10-13T08:00:00Z");
const HOME_TEAM_ID = 6;
const VISITOR_TEAM_ID = 19;

const makeTeam = (id: string, isHome: "0" | "1", score: number) =>
  ({ hasPossession: "0", id, inRedZone: "0", isHome, score, spread: 0 }) as unknown as ApiTeam;

// The real frozen night game: the feed sat on "4th Quarter, 68 seconds left, 38-20" for hours.
const makeFrozenGame = (overrides: Partial<ApiMatchup> = {}): ApiMatchup => ({
  gameSecondsRemaining: 68,
  kickoff: new Date(NOW.getTime() - 7 * 3_600_000),
  quarter: "4th Quarter",
  quarterTimeRemaining: "1:08",
  status: "INPROG",
  team: [makeTeam("NYG", "0", 20), makeTeam("DAL", "1", 38)],
  ...overrides,
});

const storedGame = {
  GameHomeScore: 38,
  GameID: 501,
  GameNumber: 1,
  GameStatus: "4th Quarter",
  GameTimeLeftInSeconds: 68,
  GameVisitorScore: 20,
  GameWeek: 5,
  HomeTeamID: HOME_TEAM_ID,
  VisitorTeamID: VISITOR_TEAM_ID,
} as Parameters<typeof updateDBGame>[1];

describe("updateDBGame with a second source", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    mockDb = createMockDb();
    markWrongSurvivorPicksAsDead.mockReset().mockResolvedValue([77]);
    mockDb.executeTakeFirstOrThrow.mockResolvedValue({ GameStatus: "Final" });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("finalizes a frozen feed game when ESPN confirms the same score", async () => {
    const result = await updateDBGame(makeFrozenGame(), storedGame, {
      completed: true,
      homeScore: 38,
      visitorScore: 20,
    });

    expect(mockDb.set).toHaveBeenCalledWith(
      expect.objectContaining({
        GameHomeScore: 38,
        GameStatus: "Final",
        GameTimeLeftInQuarter: "",
        GameTimeLeftInSeconds: 0,
        GameVisitorScore: 20,
        WinnerTeamID: HOME_TEAM_ID,
      }),
    );
    expect(markWrongSurvivorPicksAsDead).toHaveBeenCalledWith(5, VISITOR_TEAM_ID, expect.anything());
    expect(result.eliminatedUserIDs).toEqual([77]);
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining("confirmed final"), expect.anything());
  });

  it("keeps the game in progress when ESPN's score differs from the frozen snapshot", async () => {
    const game = makeFrozenGame({ team: [makeTeam("NYG", "0", 10), makeTeam("DAL", "1", 10)] });
    const stored = { ...storedGame, GameHomeScore: 10, GameVisitorScore: 10 };

    await updateDBGame(game, stored, { completed: true, homeScore: 13, visitorScore: 10 });

    expect(mockDb.set).toHaveBeenCalledWith(
      expect.objectContaining({ GameStatus: "4th Quarter", GameTimeLeftInSeconds: 68 }),
    );
    expect(markWrongSurvivorPicksAsDead).not.toHaveBeenCalled();
  });

  it("behaves as before without a second source", async () => {
    await updateDBGame(makeFrozenGame(), storedGame);

    expect(mockDb.set).toHaveBeenCalledWith(expect.objectContaining({ GameStatus: "4th Quarter" }));
    expect(markWrongSurvivorPicksAsDead).not.toHaveBeenCalled();
  });

  it("writes nothing when validation rejects the update", async () => {
    const game = makeFrozenGame({ team: [makeTeam("NYG", "0", 20), makeTeam("DAL", "1", 0)] });

    const result = await updateDBGame(game, storedGame, { completed: true, homeScore: 38, visitorScore: 20 });

    expect(mockDb.set).not.toHaveBeenCalled();
    expect(result.eliminatedUserIDs).toEqual([]);
  });
});
