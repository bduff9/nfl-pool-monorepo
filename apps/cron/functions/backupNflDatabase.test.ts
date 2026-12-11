import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const unlink = vi.fn();
const createReadStream = vi.fn();
const mysqldump = vi.fn();
const s3Send = vi.fn();
const uploadDone = vi.fn();
const getBackupName = vi.fn();
const parseDbUrl = vi.fn();

vi.mock("node:fs", () => ({
  createReadStream,
  promises: { unlink },
}));
vi.mock("mysqldump", () => ({ default: mysqldump }));
vi.mock("@nfl-pool-monorepo/utils/database", () => ({ getBackupName, parseDbUrl }));
vi.mock("@aws-sdk/client-s3", () => ({
  DeleteObjectCommand: class {
    input: unknown;
    constructor(input: unknown) {
      this.input = input;
    }
  },
  ListObjectsV2Command: class {
    input: unknown;
    constructor(input: unknown) {
      this.input = input;
    }
  },
  S3Client: class {
    send = s3Send;
  },
}));
vi.mock("@aws-sdk/lib-storage", () => ({
  Upload: class {
    input: unknown;
    done = uploadDone;
    constructor(input: unknown) {
      this.input = input;
    }
  },
}));

const originalEnv = { ...process.env };

const resetAllMocks = () => {
  createReadStream.mockReset().mockReturnValue("dump-stream");
  unlink.mockReset().mockResolvedValue(undefined);
  uploadDone.mockReset().mockResolvedValue(undefined);
  mysqldump.mockReset().mockResolvedValue(undefined);
  getBackupName.mockReset().mockReturnValue("NFLBackup-2026-01-01-AM.sql");
  parseDbUrl.mockReset().mockReturnValue({ database: "NFL", host: "localhost" });
  s3Send.mockReset();
  process.env.DATABASE_URL = "mysql://user:pass@localhost:3306/NFL";
  process.env.BACKUP_BUCKET_NAME = "backup-bucket";
  process.env.BACKUP_KEEP_COUNT = "2";
  vi.resetModules();
};

const key = (date: string, suffix: "AM" | "PM" = "AM") => `NFLBackup-${date}-${suffix}.sql`;

// 10 consecutive days of AM backups: none is a weekly keeper, even the Tuesday one
const newestTen = Array.from({ length: 10 }, (_, index) => key(`2026-12-${String(11 + index)}`));

describe("getBackupsToDelete", () => {
  it("deletes only old non-keepers when Tuesday PM backups and non-Tuesday backups are older than the newest ten", async () => {
    const { getBackupsToDelete } = await import("./backupNflDatabase");
    const keys = [
      key("2026-10-06", "PM"), // Tuesday PM: weekly keeper
      key("2026-10-06", "AM"), // Tuesday AM: ordinary
      key("2026-10-07", "PM"), // Wednesday PM: ordinary
      ...newestTen,
    ];

    expect(getBackupsToDelete(keys, 10)).toEqual([key("2026-10-06", "AM"), key("2026-10-07", "PM")]);
  });

  it("trims the oldest weekly keepers once there are more than 30", async () => {
    const { getBackupsToDelete } = await import("./backupNflDatabase");
    const tuesdays = Array.from({ length: 32 }, (_, index) => {
      const date = new Date(Date.UTC(2026, 0, 6 + index * 7));

      return key(date.toISOString().slice(0, 10), "PM");
    });

    expect(getBackupsToDelete([...tuesdays, ...newestTen], 10)).toEqual(tuesdays.slice(0, 2));
  });

  it("deletes nothing when there are no more backups than the keep count", async () => {
    const { getBackupsToDelete } = await import("./backupNflDatabase");

    expect(getBackupsToDelete([key("2026-10-07", "PM"), key("2026-10-08")], 10)).toEqual([]);
    expect(getBackupsToDelete(newestTen, 10)).toEqual([]);
  });

  it("treats names that do not match the pattern, or are not real dates, as ordinary backups", async () => {
    const { getBackupsToDelete } = await import("./backupNflDatabase");
    const keys = ["Archive-old.sql", "NFLBackup-2026-02-30-PM.sql", key("2026-10-06", "PM"), ...newestTen];

    expect(getBackupsToDelete(keys, 10)).toEqual(["Archive-old.sql", "NFLBackup-2026-02-30-PM.sql"]);
  });
});

describe("backupNflDatabase handler", () => {
  beforeEach(resetAllMocks);

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("streams the dump to S3 without reading it into memory", async () => {
    s3Send.mockResolvedValue({ Contents: [] });

    const { handler } = await import("./backupNflDatabase");
    await handler(null as never, null as never, null as never);

    expect(createReadStream).toHaveBeenCalledWith("/tmp/NFLBackup-2026-01-01-AM.sql");
    expect(uploadDone).toHaveBeenCalledTimes(1);
  });

  it("deletes only the oldest backups beyond the configured keep count", async () => {
    s3Send.mockImplementation((command) => {
      if (command.constructor.name === "ListObjectsV2Command") {
        return Promise.resolve({
          Contents: [
            { Key: "NFLBackup-2026-01-01-AM.sql" },
            { Key: "NFLBackup-2026-01-02-AM.sql" },
            { Key: "NFLBackup-2026-01-03-AM.sql" },
            { Key: "NFLBackup-2026-01-04-AM.sql" },
          ],
        });
      }
      return Promise.resolve({});
    });

    const { handler } = await import("./backupNflDatabase");
    await handler(null as never, null as never, null as never);

    const deletedKeys = s3Send.mock.calls
      .map(([command]) => command)
      .filter((command) => command.constructor.name === "DeleteObjectCommand")
      .map((command) => command.input.Key);

    expect(deletedKeys).toEqual(["NFLBackup-2026-01-01-AM.sql", "NFLBackup-2026-01-02-AM.sql"]);
  });

  it("deletes nothing when the backup count is within the keep count", async () => {
    s3Send.mockImplementation((command) => {
      if (command.constructor.name === "ListObjectsV2Command") {
        return Promise.resolve({ Contents: [{ Key: "NFLBackup-2026-01-01-AM.sql" }] });
      }
      return Promise.resolve({});
    });

    const { handler } = await import("./backupNflDatabase");
    await handler(null as never, null as never, null as never);

    const deleteCalls = s3Send.mock.calls.filter(([command]) => command.constructor.name === "DeleteObjectCommand");

    expect(deleteCalls).toHaveLength(0);
  });

  it("keeps older Tuesday PM backups when deleting", async () => {
    s3Send.mockImplementation((command) => {
      if (command.constructor.name === "ListObjectsV2Command") {
        return Promise.resolve({
          Contents: [
            { Key: key("2026-01-05", "PM") },
            { Key: key("2026-01-06", "PM") },
            { Key: key("2026-01-07", "PM") },
            { Key: key("2026-01-08", "AM") },
            { Key: key("2026-01-09", "AM") },
          ],
        });
      }
      return Promise.resolve({});
    });

    const { handler } = await import("./backupNflDatabase");
    await handler(null as never, null as never, null as never);

    const deletedKeys = s3Send.mock.calls
      .map(([command]) => command)
      .filter((command) => command.constructor.name === "DeleteObjectCommand")
      .map((command) => command.input.Key);

    expect(deletedKeys).toEqual([key("2026-01-05", "PM"), key("2026-01-07", "PM")]);
  });

  describe("typeCast warning filter", () => {
    const typeCastWarning =
      'typeCast: JSON column "ApiCallResponse" is interpreted as BINARY by default, recommended to manually set utf8 encoding: `field.string("utf8")`';
    let originalWarn: typeof console.warn;
    let downstreamWarn: ReturnType<typeof vi.fn<typeof console.warn>>;

    beforeEach(() => {
      s3Send.mockResolvedValue({ Contents: [] });
      originalWarn = console.warn;
      downstreamWarn = vi.fn<typeof console.warn>();
      console.warn = downstreamWarn;
    });

    afterEach(() => {
      console.warn = originalWarn;
    });

    it("drops the mysql2 JSON typeCast warning but forwards every other warning unchanged", async () => {
      mysqldump.mockImplementation(() => {
        console.warn(typeCastWarning);
        console.warn("something else", { detail: 1 });
        console.warn(42);

        return Promise.resolve();
      });

      const { handler } = await import("./backupNflDatabase");
      await handler(null as never, null as never, null as never);

      expect(downstreamWarn.mock.calls).toEqual([["something else", { detail: 1 }], [42]]);
    });

    it("restores the original console.warn after a successful dump", async () => {
      const { handler } = await import("./backupNflDatabase");
      await handler(null as never, null as never, null as never);

      expect(console.warn).toBe(downstreamWarn);
    });

    it("restores the original console.warn when the dump fails", async () => {
      mysqldump.mockRejectedValue(new Error("dump failed"));

      const { handler } = await import("./backupNflDatabase");

      await expect(handler(null as never, null as never, null as never)).rejects.toThrow("dump failed");
      expect(console.warn).toBe(downstreamWarn);
    });
  });
});
