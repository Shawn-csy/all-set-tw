import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { exportLocalD1, localD1File } from "./export-local-d1.mjs";

describe("streaming local D1 export", () => {
  it("matches the workerd DB namespace without guessing the newest SQLite file", () => {
    expect(localD1File("/state", "DB")).toBe(
      "/state/v3/d1/miniflare-D1DatabaseObject/e7352547963de7050bd7d94658afc4fe78b61811b7815da12d90be8e863abf4d.sqlite",
    );
  });

  it("round trips text, blobs, NULLs and 64-bit integers, excluding internal tables", async () => {
    const directory = await mkdtemp(join(tmpdir(), "finance-export-test-"));
    const source = new DatabaseSync(join(directory, "source.sqlite"));
    const restored = new DatabaseSync(":memory:");
    try {
      const schema =
        'CREATE TABLE "items" (id INTEGER PRIMARY KEY, value TEXT, payload BLOB, amount REAL)';
      source.exec(`${schema}; CREATE TABLE _cf_METADATA (value TEXT);`);
      source
        .prepare("INSERT INTO items VALUES (?, ?, ?, ?)")
        .run(
          9223372036854775807n,
          "引號 ' 換行\n分號;\u0000end",
          new Uint8Array([0, 255, 128]),
          1.25,
        );
      source
        .prepare("INSERT INTO items VALUES (?, ?, ?, ?)")
        .run(2, null, new Uint8Array(), null);
      const output = join(directory, "dump.sql");
      await exportLocalD1(join(directory, "source.sqlite"), output, ["items"]);
      const sql = await readFile(output, "utf8");
      expect(sql).not.toContain("_cf_METADATA");
      restored.exec(`${schema};${sql}`);
      const original = source.prepare("SELECT * FROM items ORDER BY id");
      const result = restored.prepare("SELECT * FROM items ORDER BY id");
      original.setReadBigInts(true);
      result.setReadBigInts(true);
      expect(result.all()).toEqual(original.all());
    } finally {
      source.close();
      restored.close();
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("fails closed for missing databases and incomplete schemas", async () => {
    const directory = await mkdtemp(join(tmpdir(), "finance-export-test-"));
    try {
      await expect(
        exportLocalD1(
          join(directory, "missing.sqlite"),
          join(directory, "missing.sql"),
          ["items"],
        ),
      ).rejects.toThrow();
      const source = new DatabaseSync(join(directory, "source.sqlite"));
      source.close();
      await expect(
        exportLocalD1(
          join(directory, "source.sqlite"),
          join(directory, "dump.sql"),
          ["items"],
        ),
      ).rejects.toThrow("Missing backup table");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
