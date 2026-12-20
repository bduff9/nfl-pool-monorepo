import { beforeEach, describe, expect, it, vi } from "vitest";

const getCurrentWeek = vi.fn();
const checkDBIfUpdatesNeeded = vi.fn();
const getSingleWeekFromApi = vi.fn();
const getDbGameFromApi = vi.fn();
const parseTeamsFromApi = vi.fn();
const getTeamsFromDB = vi.fn();
const updateTeamData = vi.fn();
const updateSpreads = vi.fn();
const updateDBGame = vi.fn();
const updateMissedPicks = vi.fn();
const markEmptySurvivorPicksAsDead = vi.fn();
const updateSurvivorMV = vi.fn();
const updateWeeklyMV = vi.fn();
const updateOverallMV = vi.fn();
const updateBestPlacementWeekly = vi.fn();
const updateBestPlacementOverall = vi.fn();
const updateAllPayouts = vi.fn();
const lockLatePaymentUsers = vi.fn();
const getSystemYear = vi.fn();
const hasSystemValue = vi.fn();
const setSystemValue = vi.fn();
const hasUnfinishedGames = vi.fn();
const sendWeekStartedNotifications = vi.fn();
const sendPicksAutoSubmittedNotifications = vi.fn();
const sendSurvivorEliminatedNotifications = vi.fn();
const sendWeekEndedNotifications = vi.fn();
const sendWeeklyEmails = vi.fn();
const getArticlesForWeek = vi.fn();
const fetchEspnLiveGames = vi.fn();
const needsSecondSource = vi.fn();
const toSecondSource = vi.fn();

vi.mock("@nfl-pool-monorepo/db/src/queries/week", () => ({ getCurrentWeek }));
vi.mock("@nfl-pool-monorepo/db/src/queries/game", () => ({
  checkDBIfUpdatesNeeded,
  getDbGameFromApi,
  hasUnfinishedGames,
}));
vi.mock("@nfl-pool-monorepo/db/src/queries/systemValue", () => ({ getSystemYear, hasSystemValue }));
vi.mock("@nfl-pool-monorepo/db/src/mutations/systemValue", () => ({ setSystemValue }));
vi.mock("@nfl-pool-monorepo/db/src/queries/team", () => ({ getTeamsFromDB }));
vi.mock("@nfl-pool-monorepo/api/src", () => ({ getSingleWeekFromApi }));
vi.mock("@nfl-pool-monorepo/api/src/utils", () => ({ parseTeamsFromApi }));
vi.mock("@nfl-pool-monorepo/api/src/espn/fetch", () => ({ fetchEspnLiveGames }));
vi.mock("@nfl-pool-monorepo/api/src/secondSource", () => ({ needsSecondSource, toSecondSource }));
vi.mock("@nfl-pool-monorepo/db/src/mutations/team", () => ({ updateTeamData }));
vi.mock("@nfl-pool-monorepo/api/src/newsArticles", () => ({ getArticlesForWeek }));
vi.mock("@nfl-pool-monorepo/api/src/mutations/game", () => ({ updateDBGame, updateSpreads }));
vi.mock("@nfl-pool-monorepo/db/src/mutations/pick", () => ({ updateMissedPicks }));
vi.mock("@nfl-pool-monorepo/db/src/mutations/survivorPick", () => ({ markEmptySurvivorPicksAsDead }));
vi.mock("@nfl-pool-monorepo/db/src/mutations/survivorMv", () => ({ updateSurvivorMV }));
vi.mock("@nfl-pool-monorepo/db/src/mutations/weeklyMv", () => ({ updateWeeklyMV }));
vi.mock("@nfl-pool-monorepo/db/src/mutations/overallMv", () => ({ updateOverallMV }));
vi.mock("@nfl-pool-monorepo/db/src/mutations/bestPlacement", () => ({
  updateBestPlacementOverall,
  updateBestPlacementWeekly,
}));
vi.mock("@nfl-pool-monorepo/api/src/payment", () => ({ lockLatePaymentUsers }));
vi.mock("@nfl-pool-monorepo/db/src/mutations/payment", () => ({ updateAllPayouts }));
vi.mock("@nfl-pool-monorepo/transactional/src/picksAutoSubmitted", () => ({ sendPicksAutoSubmittedNotifications }));
vi.mock("@nfl-pool-monorepo/transactional/src/survivorEliminated", () => ({ sendSurvivorEliminatedNotifications }));
vi.mock("@nfl-pool-monorepo/transactional/src/alerts", () => ({
  sendWeekEndedNotifications,
  sendWeeklyEmails,
  sendWeekStartedNotifications,
}));

// Stateful stand-in for SystemValues: hasSystemValue is true only for "1", like the real one
const flags = new Map<string, string>();

const PAST = new Date(Date.now() - 60 * 60 * 1000);
const FUTURE = new Date(Date.now() + 60 * 60 * 1000);

const makeGame = (overrides: Record<string, unknown> = {}) => ({
  kickoff: PAST,
  status: "INPROGRESS",
  team: [
    { id: "5", isHome: true },
    { id: "9", isHome: false },
  ],
  ...overrides,
});

const resetAllMocks = () => {
  getCurrentWeek.mockReset().mockResolvedValue(5);
  checkDBIfUpdatesNeeded.mockReset().mockResolvedValue(true);
  getSingleWeekFromApi.mockReset().mockResolvedValue([]);
  getDbGameFromApi.mockReset().mockResolvedValue({ GameNumber: 2, GameStatus: "Pregame" });
  parseTeamsFromApi.mockReset().mockReturnValue([{ id: "5" }, { id: "9" }]);
  getTeamsFromDB.mockReset().mockResolvedValue({ "5": 1, "9": 1 });
  updateTeamData.mockReset().mockResolvedValue(undefined);
  updateSpreads.mockReset().mockResolvedValue(undefined);
  updateDBGame.mockReset().mockResolvedValue({ eliminatedUserIDs: [], GameStatus: "InProgress" });
  updateMissedPicks.mockReset().mockResolvedValue([]);
  markEmptySurvivorPicksAsDead.mockReset().mockResolvedValue([]);
  updateSurvivorMV.mockReset().mockResolvedValue(undefined);
  updateWeeklyMV.mockReset().mockResolvedValue(undefined);
  updateOverallMV.mockReset().mockResolvedValue(undefined);
  updateBestPlacementWeekly.mockReset().mockResolvedValue(undefined);
  updateBestPlacementOverall.mockReset().mockResolvedValue(undefined);
  updateAllPayouts.mockReset().mockResolvedValue(undefined);
  lockLatePaymentUsers.mockReset().mockResolvedValue(undefined);
  getSystemYear.mockReset().mockResolvedValue(2026);
  flags.clear();
  hasSystemValue.mockReset().mockImplementation((key: string) => Promise.resolve(flags.get(key) === "1"));
  setSystemValue.mockReset().mockImplementation((key: string, value: string) => {
    flags.set(key, value);

    return Promise.resolve();
  });
  hasUnfinishedGames.mockReset().mockResolvedValue(false);
  sendPicksAutoSubmittedNotifications.mockReset().mockResolvedValue(undefined);
  sendSurvivorEliminatedNotifications.mockReset().mockResolvedValue(undefined);
  sendWeekStartedNotifications.mockReset().mockResolvedValue(undefined);
  sendWeekEndedNotifications.mockReset().mockResolvedValue(undefined);
  sendWeeklyEmails.mockReset().mockResolvedValue(undefined);
  getArticlesForWeek.mockReset().mockResolvedValue([]);
  fetchEspnLiveGames.mockReset().mockResolvedValue([]);
  needsSecondSource.mockReset().mockReturnValue(false);
  toSecondSource.mockReset().mockReturnValue(null);
  vi.resetModules();
};

describe("liveGameUpdater handler", () => {
  beforeEach(resetAllMocks);

  it("exits early when no DB updates are needed", async () => {
    checkDBIfUpdatesNeeded.mockResolvedValue(false);

    const { handler } = await import("./liveGameUpdater");
    await handler(null as never, null as never, null as never);

    expect(getSingleWeekFromApi).not.toHaveBeenCalled();
  });

  it("exits early when the API returns no games", async () => {
    getSingleWeekFromApi.mockResolvedValue([]);

    const { handler } = await import("./liveGameUpdater");
    await handler(null as never, null as never, null as never);

    expect(getTeamsFromDB).not.toHaveBeenCalled();
  });

  it("only updates spreads for games that haven't kicked off yet", async () => {
    getSingleWeekFromApi.mockResolvedValue([makeGame({ kickoff: FUTURE, status: "SCHED" })]);

    const { handler } = await import("./liveGameUpdater");
    await handler(null as never, null as never, null as never);

    expect(updateSpreads).toHaveBeenCalled();
    expect(updateDBGame).not.toHaveBeenCalled();
  });

  it("processes missed picks and sends week-started notifications for the first game moving out of Pregame", async () => {
    getDbGameFromApi.mockResolvedValue({ GameNumber: 1, GameStatus: "Pregame" });
    getSingleWeekFromApi.mockResolvedValue([makeGame()]);

    const { handler } = await import("./liveGameUpdater");
    await handler(null as never, null as never, null as never);

    expect(updateMissedPicks).toHaveBeenCalled();
    expect(sendWeekStartedNotifications).toHaveBeenCalledWith(5);
    expect(markEmptySurvivorPicksAsDead).toHaveBeenCalledWith(5);
  });

  it("recalculates all MVs and best placements when a game transitions to Final", async () => {
    getDbGameFromApi.mockResolvedValue({ GameNumber: 2, GameStatus: "InProgress" });
    updateDBGame.mockResolvedValue({ GameStatus: "Final" });
    getSingleWeekFromApi.mockResolvedValue([makeGame()]);

    const { handler } = await import("./liveGameUpdater");
    await handler(null as never, null as never, null as never);

    expect(updateWeeklyMV).toHaveBeenCalledWith(5);
    expect(updateOverallMV).toHaveBeenCalledWith(5);
    expect(updateBestPlacementWeekly).toHaveBeenCalledWith(5);
    expect(updateBestPlacementOverall).toHaveBeenCalledWith(5);
  });

  it("triggers payouts and week-ended notifications once every game for the week is Final", async () => {
    getDbGameFromApi.mockResolvedValue({ GameNumber: 1, GameStatus: "InProgress" });
    updateDBGame.mockResolvedValue({ GameStatus: "Final" });
    getSingleWeekFromApi.mockResolvedValue([makeGame()]);

    const { handler } = await import("./liveGameUpdater");
    await handler(null as never, null as never, null as never);

    expect(updateAllPayouts).toHaveBeenCalledWith(5);
    expect(sendWeekEndedNotifications).toHaveBeenCalledWith(5);
    expect(sendWeeklyEmails).toHaveBeenCalledWith(5, []);
    expect(lockLatePaymentUsers).toHaveBeenCalledWith(5);
  });

  it("doesn't trigger payouts while games for the week are still in progress", async () => {
    getDbGameFromApi.mockResolvedValue({ GameNumber: 1, GameStatus: "InProgress" });
    updateDBGame.mockResolvedValue({ GameStatus: "InProgress" });
    getSingleWeekFromApi.mockResolvedValue([makeGame()]);
    hasUnfinishedGames.mockResolvedValue(true);

    const { handler } = await import("./liveGameUpdater");
    await handler(null as never, null as never, null as never);

    expect(updateAllPayouts).not.toHaveBeenCalled();
  });
  describe("standings refresh flag", () => {
    const STALE_FLAG = "Stale-2026-5";
    const standingsUpdates = [
      ["updateWeeklyMV", updateWeeklyMV],
      ["updateOverallMV", updateOverallMV],
      ["updateSurvivorMV", updateSurvivorMV],
      ["updateBestPlacementWeekly", updateBestPlacementWeekly],
      ["updateBestPlacementOverall", updateBestPlacementOverall],
    ] as const;

    const trackCalls = () => {
      const order: string[] = [];

      setSystemValue.mockImplementation((key: string, value: string) => {
        flags.set(key, value);
        order.push(`set ${key}=${value}`);

        return Promise.resolve();
      });
      sendSurvivorEliminatedNotifications.mockImplementation(() => {
        order.push("sendSurvivorEliminatedNotifications");

        return Promise.resolve();
      });

      for (const [name, fn] of standingsUpdates) {
        fn.mockImplementation(() => {
          order.push(name);

          return Promise.resolve();
        });
      }

      updateAllPayouts.mockImplementation(() => {
        order.push("updateAllPayouts");

        return Promise.resolve();
      });

      return order;
    };

    it("only writes flag names that fit SystemValues.SystemValueName (varchar(20)), even for week 18", async () => {
      const names: string[] = [];

      setSystemValue.mockImplementation((key: string, value: string) => {
        flags.set(key, value);
        names.push(key);

        return Promise.resolve();
      });
      getCurrentWeek.mockResolvedValue(18);
      getDbGameFromApi.mockResolvedValue({ GameNumber: 2, GameStatus: "Pregame" });
      updateDBGame.mockResolvedValue({ eliminatedUserIDs: [], GameStatus: "Final" });
      getSingleWeekFromApi.mockResolvedValue([makeGame()]);
      hasUnfinishedGames.mockResolvedValue(false);

      const { handler } = await import("./liveGameUpdater");
      await handler(null as never, null as never, null as never);

      expect(names).toEqual(expect.arrayContaining(["Stale-2026-18", "Finalized-2026-18"]));
      expect(names.filter((name) => name.length > 20)).toEqual([]);
    });

    it("sets the flag before the notifications, then refreshes standings in order and clears the flag", async () => {
      const order = trackCalls();

      getDbGameFromApi.mockResolvedValue({ GameNumber: 2, GameStatus: "InProgress" });
      updateDBGame.mockResolvedValue({ eliminatedUserIDs: [3], GameStatus: "Final" });
      getSingleWeekFromApi.mockResolvedValue([makeGame()]);
      hasUnfinishedGames.mockResolvedValue(true);

      const { handler } = await import("./liveGameUpdater");
      await handler(null as never, null as never, null as never);

      expect(order).toEqual([
        `set ${STALE_FLAG}=1`,
        "sendSurvivorEliminatedNotifications",
        "updateWeeklyMV",
        "updateOverallMV",
        "updateSurvivorMV",
        "updateBestPlacementWeekly",
        "updateBestPlacementOverall",
        `set ${STALE_FLAG}=0`,
      ]);
      expect(flags.get(STALE_FLAG)).toBe("0");
    });

    it("refreshes standings before finalizing when the flag is left over and no updates are needed", async () => {
      const order = trackCalls();

      flags.set(STALE_FLAG, "1");
      checkDBIfUpdatesNeeded.mockResolvedValue(false);

      const { handler } = await import("./liveGameUpdater");
      await handler(null as never, null as never, null as never);

      expect(order.indexOf("updateWeeklyMV")).toBeGreaterThanOrEqual(0);
      expect(order.indexOf(`set ${STALE_FLAG}=0`)).toBeGreaterThan(order.indexOf("updateBestPlacementOverall"));
      expect(order.indexOf("updateAllPayouts")).toBeGreaterThan(order.indexOf(`set ${STALE_FLAG}=0`));
    });

    it("refreshes standings before finalizing when the API returned no games", async () => {
      const order = trackCalls();

      flags.set(STALE_FLAG, "1");
      getSingleWeekFromApi.mockResolvedValue([]);

      const { handler } = await import("./liveGameUpdater");
      await handler(null as never, null as never, null as never);

      expect(order.indexOf("updateOverallMV")).toBeGreaterThanOrEqual(0);
      expect(order.indexOf("updateAllPayouts")).toBeGreaterThan(order.indexOf(`set ${STALE_FLAG}=0`));
    });

    it("runs no standings update when the flag is not set and no game flipped to Final", async () => {
      getDbGameFromApi.mockResolvedValue({ GameNumber: 2, GameStatus: "InProgress" });
      updateDBGame.mockResolvedValue({ eliminatedUserIDs: [], GameStatus: "InProgress" });
      getSingleWeekFromApi.mockResolvedValue([makeGame()]);
      hasUnfinishedGames.mockResolvedValue(true);

      const { handler } = await import("./liveGameUpdater");
      await handler(null as never, null as never, null as never);

      for (const [, fn] of standingsUpdates) {
        expect(fn).not.toHaveBeenCalled();
      }
      expect(flags.has(STALE_FLAG)).toBe(false);
    });

    it("leaves the flag set, and does not finalize the week, when one of the updates throws", async () => {
      flags.set(STALE_FLAG, "1");
      checkDBIfUpdatesNeeded.mockResolvedValue(false);
      updateOverallMV.mockRejectedValue(new Error("db timeout"));

      const { handler } = await import("./liveGameUpdater");

      await expect(handler(null as never, null as never, null as never)).rejects.toThrow("db timeout");

      expect(flags.get(STALE_FLAG)).toBe("1");
      expect(updateSurvivorMV).not.toHaveBeenCalled();
      expect(updateAllPayouts).not.toHaveBeenCalled();
    });
  });

  describe("week start", () => {
    const STARTED_FLAG = "Started-2026-5";

    const setUpWeekStart = () => {
      const order: string[] = [];
      const record = (name: string, fn: ReturnType<typeof vi.fn>, result?: unknown) =>
        fn.mockImplementation(() => {
          order.push(name);

          return Promise.resolve(result);
        });

      record("markEmptySurvivorPicksAsDead", markEmptySurvivorPicksAsDead, [11, 12]);
      record("updateSurvivorMV", updateSurvivorMV);
      record("sendWeekStartedNotifications", sendWeekStartedNotifications);
      record("sendSurvivorEliminatedNotifications", sendSurvivorEliminatedNotifications);
      setSystemValue.mockImplementation((key: string, value: string) => {
        flags.set(key, value);
        order.push(`set ${key}`);

        return Promise.resolve();
      });
      getDbGameFromApi.mockResolvedValue({ GameNumber: 1, GameStatus: "Pregame" });
      getSingleWeekFromApi.mockResolvedValue([makeGame()]);
      hasUnfinishedGames.mockResolvedValue(true);

      return order;
    };

    it("does the repeatable database work first, then sets the flag, then sends messages", async () => {
      const order = setUpWeekStart();

      const { handler } = await import("./liveGameUpdater");
      await handler(null as never, null as never, null as never);

      expect(order).toEqual([
        "markEmptySurvivorPicksAsDead",
        "updateSurvivorMV",
        `set ${STARTED_FLAG}`,
        "sendWeekStartedNotifications",
        "sendSurvivorEliminatedNotifications",
      ]);
      expect(sendSurvivorEliminatedNotifications).toHaveBeenCalledWith(5, [11, 12]);
    });

    it("has already eliminated players and set the flag when sending the week-start notifications throws", async () => {
      setUpWeekStart();
      sendWeekStartedNotifications.mockRejectedValue(new Error("email down"));
      vi.spyOn(console, "error").mockImplementation(() => undefined);

      const { handler } = await import("./liveGameUpdater");
      await handler(null as never, null as never, null as never);

      expect(markEmptySurvivorPicksAsDead).toHaveBeenCalledWith(5);
      expect(updateSurvivorMV).toHaveBeenCalledWith(5);
      expect(flags.get(STARTED_FLAG)).toBe("1");
    });

    it("does none of the five steps when the flag is already set", async () => {
      setUpWeekStart();
      flags.set(STARTED_FLAG, "1");

      const { handler } = await import("./liveGameUpdater");
      await handler(null as never, null as never, null as never);

      expect(markEmptySurvivorPicksAsDead).not.toHaveBeenCalled();
      expect(updateSurvivorMV).not.toHaveBeenCalled();
      expect(sendWeekStartedNotifications).not.toHaveBeenCalled();
      expect(sendSurvivorEliminatedNotifications).not.toHaveBeenCalled();
    });
  });

  describe("second source", () => {
    const espnGames = [{ eventId: "1" }];
    const confirmation = { completed: true, homeScore: 38, visitorScore: 20 };

    it("does not fetch ESPN when no game needs it", async () => {
      getSingleWeekFromApi.mockResolvedValue([makeGame(), makeGame()]);

      const { handler } = await import("./liveGameUpdater");
      await handler(null as never, null as never, null as never);

      expect(fetchEspnLiveGames).not.toHaveBeenCalled();
      expect(toSecondSource).not.toHaveBeenCalled();
      expect(updateDBGame).toHaveBeenCalledTimes(2);
      expect(updateDBGame.mock.calls.map((call) => call[2])).toEqual([undefined, undefined]);
    });

    it("fetches ESPN once for a run where two games need it and passes each its own second source", async () => {
      const first = makeGame();
      const second = makeGame();

      needsSecondSource.mockReturnValue(true);
      fetchEspnLiveGames.mockResolvedValue(espnGames);
      toSecondSource.mockReturnValue(confirmation);
      getSingleWeekFromApi.mockResolvedValue([first, second]);

      const { handler } = await import("./liveGameUpdater");
      await handler(null as never, null as never, null as never);

      expect(fetchEspnLiveGames).toHaveBeenCalledTimes(1);
      expect(toSecondSource).toHaveBeenCalledTimes(2);
      expect(toSecondSource).toHaveBeenCalledWith(espnGames, "5", "9");
      expect(updateDBGame).toHaveBeenNthCalledWith(1, first, expect.anything(), confirmation);
      expect(updateDBGame).toHaveBeenNthCalledWith(2, second, expect.anything(), confirmation);
    });

    it("only fetches ESPN for the games that need it, and only passes them a second source", async () => {
      const quiet = makeGame();
      const frozen = makeGame();

      needsSecondSource.mockReturnValueOnce(false).mockReturnValueOnce(true);
      fetchEspnLiveGames.mockResolvedValue(espnGames);
      toSecondSource.mockReturnValue(confirmation);
      getSingleWeekFromApi.mockResolvedValue([quiet, frozen]);

      const { handler } = await import("./liveGameUpdater");
      await handler(null as never, null as never, null as never);

      expect(fetchEspnLiveGames).toHaveBeenCalledTimes(1);
      expect(updateDBGame).toHaveBeenNthCalledWith(1, quiet, expect.anything(), undefined);
      expect(updateDBGame).toHaveBeenNthCalledWith(2, frozen, expect.anything(), confirmation);
    });

    it("falls back to today's behavior when ESPN fails, without failing the run", async () => {
      const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);

      needsSecondSource.mockReturnValue(true);
      fetchEspnLiveGames.mockRejectedValue(new Error("ESPN down"));
      toSecondSource.mockImplementation((games: unknown) => (games === null ? null : confirmation));
      getSingleWeekFromApi.mockResolvedValue([makeGame(), makeGame()]);

      const { handler } = await import("./liveGameUpdater");

      await expect(handler(null as never, null as never, null as never)).resolves.toBeUndefined();

      expect(fetchEspnLiveGames).toHaveBeenCalledTimes(1);
      expect(toSecondSource).toHaveBeenCalledWith(null, "5", "9");
      expect(updateDBGame).toHaveBeenCalledTimes(2);
      expect(updateDBGame.mock.calls.map((call) => call[2])).toEqual([null, null]);
      expect(consoleError).toHaveBeenCalledWith(expect.stringContaining("ESPN"), expect.anything());

      consoleError.mockRestore();
    });
  });
});
