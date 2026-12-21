import sqlite from "node:sqlite";
const { DatabaseSync, backup } = sqlite;
import { chmod, mkdir, readdir, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { BACKUP_TABLES } from "./backup-local-d1.mjs";
import { localD1File } from "./export-local-d1.mjs";

const pattern = /^finance-(\d{13})\.sqlite$/;
const hour = 3600000;
export function expiredSnapshots(names) {
  const buckets = [new Set(), new Set(), new Set()];
  const intervals = [
    [hour, 24],
    [24 * hour, 7],
    [168 * hour, 4],
  ];
  return names
    .filter((name) => pattern.test(name))
    .sort()
    .reverse()
    .filter((name) => {
      const time = Number(name.match(pattern)[1]);
      let keep = false;
      intervals.forEach(([duration, limit], i) => {
        const key = Math.floor(time / duration);
        if (buckets[i].size < limit && !buckets[i].has(key)) {
          buckets[i].add(key);
          keep = true;
        }
      });
      return !keep;
    });
}

export async function snapshot(source, directory, now = Date.now()) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const final = join(directory, `finance-${now}.sqlite`);
  const tmp = final + ".partial";
  const db = new DatabaseSync(source, { readOnly: true });
  try {
    // Node 22.13 lacks the online backup API. VACUUM INTO also reads a consistent snapshot.
    if (backup) await backup(db, tmp, { rate: 128 });
    else db.prepare("VACUUM INTO ?").run(tmp);
    await chmod(tmp, 0o600);
    const copy = new DatabaseSync(tmp);
    try {
      copy.exec("PRAGMA journal_mode=DELETE");
      if (copy.prepare("PRAGMA integrity_check").get().integrity_check !== "ok")
        throw new Error("Snapshot integrity failure");
      const has = copy.prepare(
        "SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?",
      );
      for (const table of [...BACKUP_TABLES, "d1_migrations"])
        if (!has.get(table)) throw new Error("Missing table: " + table);
    } finally {
      copy.close();
    }
    await rename(tmp, final);
  } finally {
    db.close();
    await rm(tmp, { force: true });
  }
  for (const name of expiredSnapshots(await readdir(directory)))
    await rm(join(directory, name), { force: true });
  return final;
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  process.umask(0o077);
  const { unstable_readConfig } = await import("wrangler");
  const config = unstable_readConfig({
    config: process.env.WORKER_RUNTIME_CONFIG,
  });
  const binding = config.d1_databases.find((d) => d.binding === "DB");
  if (!binding || binding.remote) throw new Error("Expected local DB");
  const source = localD1File(
    dirname(process.env.WORKER_STATE_PATH),
    binding.preview_database_id || binding.database_id || binding.binding,
  );
  console.log(
    "[snapshot] verified",
    await snapshot(source, process.env.FINANCE_SNAPSHOT_DIR),
  );
}
