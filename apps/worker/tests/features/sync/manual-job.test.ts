import { it, expect } from "vitest";
import { createTestD1 } from "../../../../../packages/db/testing/d1";
import {
  startManualSyncJob,
  SyncAlreadyRunningError,
  type SyncOutcome,
} from "../../../src/features/sync/service";
import { emptySyncNewRecordCounts } from "../../../src/features/sync/persistence";
import { getSyncJobs } from "../../../src/features/sync/schedule-service";
import type { Env } from "../../../src/platform/env";

it("exposes an owned lock, rejects duplicate jobs and releases after success and failure", async () => {
  const { binding: DB, mf } = await createTestD1();
  try {
    const env = { DB } as Env;
    const now = new Date().toISOString();
    await DB.prepare(
      `INSERT OR IGNORE INTO sync_jobs (id,connector_id,scope,enabled,interval_minutes,next_run_at,created_at,updated_at)
 VALUES ('taishin:all','taishin','all',1,1440,?,?,?)`,
    )
      .bind(now, now, now)
      .run();
    const read = async () =>
      (await getSyncJobs(DB)).find((j) => j.id === "taishin:all");
    let finish!: (result: SyncOutcome) => void;
    const work = new Promise<SyncOutcome>((resolve) => {
      finish = resolve;
    });
    const start = () => startManualSyncJob(env, "taishin", "all", () => work);
    const job = await start();
    expect(await read()).toMatchObject({ running: true, lockedBy: job.runId });
    await expect(start()).rejects.toBeInstanceOf(SyncAlreadyRunningError);
    finish({
      success: true,
      connectorId: "taishin",
      scope: "all",
      records: 0,
      cursorUpdated: false,
      newRecords: emptySyncNewRecordCounts(),
    });
    await job.completion;
    expect(await read()).toMatchObject({
      running: false,
      lockedBy: null,
      lastStatus: "success",
    });
    const failed = await startManualSyncJob(env, "taishin", "all", async () => {
      throw new Error("synthetic failure");
    });
    await expect(failed.completion).rejects.toThrow("synthetic failure");
    expect(await read()).toMatchObject({
      running: false,
      lockedBy: null,
      lastStatus: "failed",
    });
  } finally {
    await mf.dispose();
  }
}, 30000);
