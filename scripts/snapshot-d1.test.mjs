import { it, expect } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKUP_TABLES } from "./backup-local-d1.mjs";
import { expiredSnapshots, snapshot } from "./snapshot-d1.mjs";

it("retains recent hours, days and weeks without touching other files", () => {
  const names = Array.from(
    { length: 1200 },
    (_, i) => `finance-${1800000000000 - i * 3600000}.sqlite`,
  );
  const expired = expiredSnapshots([
    ...names,
    "manual.sqlite",
    "finance-1800000000000.sqlite.partial",
  ]);
  const kept = names.filter((n) => !expired.includes(n));
  expect(kept.length + expired.length).toBe(names.length);
  expect(kept.length).toBeLessThanOrEqual(35);
  expect(kept.slice(0, 24)).toEqual(names.slice(0, 24));
  for (const [period, count] of [
    [24, 7],
    [168, 4],
  ]) {
    const keys = (list) => [
      ...new Set(
        list.map((n) =>
          Math.floor(Number(n.slice(8, 21)) / (3600000 * period)),
        ),
      ),
    ];
    expect(keys(kept).slice(0, count)).toEqual(keys(names).slice(0, count));
  }
});
it("restores committed WAL rows and leaves the last good backup after failure", async () => {
  const dir = await mkdtemp(join(tmpdir(), "snap-"));
  const dbPath = join(dir, "live.sqlite"),
    dest = join(dir, "backups");
  const db = new DatabaseSync(dbPath);
  try {
    db.exec("PRAGMA journal_mode=WAL");
    for (const table of [...BACKUP_TABLES, "d1_migrations"])
      db.exec(`CREATE TABLE "${table}" (id INTEGER)`);
    db.exec("INSERT INTO d1_migrations VALUES (42)");
    await snapshot(dbPath, dest, 1800000000001);
    const file = await snapshot(dbPath, dest, 1800000000002);
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    db.exec("DROP TABLE d1_migrations");
    await expect(snapshot(dbPath, dest, 1800000001000)).rejects.toThrow(
      "Missing table",
    );
    expect(await readdir(dest)).toEqual(["finance-1800000000002.sqlite"]);
    const restored = new DatabaseSync(file, { readOnly: true });
    try {
      expect(restored.prepare("SELECT id FROM d1_migrations").get().id).toBe(
        42,
      );
    } finally {
      restored.close();
    }
  } finally {
    db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
