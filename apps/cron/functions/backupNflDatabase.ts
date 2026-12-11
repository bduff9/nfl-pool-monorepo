import { createReadStream, promises as fs } from "node:fs";

import { DeleteObjectCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import { getBackupName, parseDbUrl } from "@nfl-pool-monorepo/utils/database";
import type { Handler } from "aws-lambda";
import mysqldump from "mysqldump";

const WEEKLY_KEEPER_COUNT = 30;
const BACKUP_NAME_PATTERN = /^NFLBackup-(\d{4})-(\d{2})-(\d{2})-(AM|PM)\.sql$/;
const TUESDAY = 2;

// Tuesday PM (UTC) is the first backup after the Monday night game has settled, so one per week is worth keeping
// long after the newest backups have rolled off. Names that do not parse are ordinary backups.
const isWeeklyKeeper = (key: string): boolean => {
  const match = BACKUP_NAME_PATTERN.exec(key);

  if (!match) {
    return false;
  }

  const [, year, month, day, amPm] = match;
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  const isRealDate =
    date.getUTCFullYear() === Number(year) &&
    date.getUTCMonth() === Number(month) - 1 &&
    date.getUTCDate() === Number(day);

  return amPm === "PM" && isRealDate && date.getUTCDay() === TUESDAY;
};

/**
 * Given every backup key sorted oldest first, returns the keys to delete: everything except the newest keepCount
 * backups and the newest WEEKLY_KEEPER_COUNT weekly keepers. Both sets are measured from the newest backup, so
 * nothing is ever deleted unless enough newer backups exist.
 */
export const getBackupsToDelete = (sortedKeys: string[], keepCount: number): string[] => {
  const newest = sortedKeys.slice(Math.max(sortedKeys.length - keepCount, 0));
  const weeklyKeepers = sortedKeys.filter(isWeeklyKeeper).slice(-WEEKLY_KEEPER_COUNT);
  const keep = new Set([...newest, ...weeklyKeepers]);

  return sortedKeys.filter((key) => !keep.has(key));
};

const TYPE_CAST_WARNING_PREFIX = "typeCast: JSON column";

export const handler: Handler<never, void> = async (_event, _context) => {
  const timeStamp = new Date().toISOString();

  console.log(`Executing mysqldump at ${timeStamp}...`);

  const connection = parseDbUrl(process.env.DATABASE_URL ?? "");
  const blobName = getBackupName();
  const dumpFile = `/tmp/${blobName}`;

  // mysqldump passes its own typeCast to mysql2, which then warns once per JSON cell per row that the column is read
  // as BINARY (about 8,000 lines per backup run). The library offers no option to avoid it, so drop just those
  // warnings while the dump runs and let every other warning through.
  const originalWarn = console.warn;

  console.warn = (...args: Parameters<typeof console.warn>) => {
    if (typeof args[0] === "string" && args[0].startsWith(TYPE_CAST_WARNING_PREFIX)) {
      return;
    }

    originalWarn(...args);
  };

  try {
    await mysqldump({
      connection,
      dump: {
        data: {
          format: false,
          lockTables: true,
          maxRowsPerInsertStatement: 9999,
          verbose: true,
        },
        schema: {
          format: false,
          table: {
            dropIfExist: true,
          },
        },
        trigger: {
          dropIfExist: true,
        },
      },
      dumpToFile: dumpFile,
    });
  } finally {
    console.warn = originalWarn;
  }

  console.log(`Dump finished at ${new Date().toISOString()}!`);

  console.log("Uploading to AWS S3 as blob:", blobName);

  const client = new S3Client({
    region: process.env.AWS_R ?? "",
  });

  // Stream the dump straight to S3 in parts - loading the whole file into memory would
  // OOM the Lambda as the database grows over the season.
  const upload = new Upload({
    client,
    params: {
      Body: createReadStream(dumpFile),
      Bucket: process.env.BACKUP_BUCKET_NAME,
      Key: blobName,
    },
  });

  await upload.done();

  console.log("Blob was uploaded successfully.");

  console.log("Deleting temp file...", dumpFile);

  await fs.unlink(dumpFile);

  console.log("Temp file deleted!");

  console.log("Listing blobs...");

  const backups: string[] = [];
  let continuationToken: string | undefined;

  do {
    const listCommand = new ListObjectsV2Command({
      Bucket: process.env.BACKUP_BUCKET_NAME,
      ContinuationToken: continuationToken,
    });

    const { Contents: blobs, NextContinuationToken } = await client.send(listCommand);

    for (const blob of blobs ?? []) {
      if (blob.Key) {
        console.log(blob.Key);
        backups.push(blob.Key);
      }
    }

    continuationToken = NextContinuationToken;
  } while (continuationToken);

  backups.sort();
  console.log(`Found ${backups.length} backups`);

  // Number(...) of an unset env is NaN, which would silently disable retention.
  const keepCount = Number(process.env.BACKUP_KEEP_COUNT ?? 10) || 10;

  for (const backupToDelete of getBackupsToDelete(backups, keepCount)) {
    const deleteCommand = new DeleteObjectCommand({
      Bucket: process.env.BACKUP_BUCKET_NAME,
      Key: backupToDelete,
    });

    await client.send(deleteCommand);
  }

  console.log("Backup NFL database function ran!", new Date().toISOString());
};
