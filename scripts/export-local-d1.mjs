import { createHash, createHmac } from "node:crypto";
import { open } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

const namespace = "miniflare-D1DatabaseObject";

// workerd's idFromName derivation for the pinned Miniflare D1 namespace.
export function localD1File(persistTo, databaseId) {
  const key = createHash("sha256").update(namespace).digest();
  const name = createHmac("sha256", key)
    .update(databaseId)
    .digest()
    .subarray(0, 16);
  const signature = createHmac("sha256", key)
    .update(name)
    .digest()
    .subarray(0, 16);
  return resolve(
    persistTo,
    "v3",
    "d1",
    namespace,
    `${Buffer.concat([name, signature]).toString("hex")}.sqlite`,
  );
}

function identifier(value) {
  return `"${value.replaceAll('"', '""')}"`;
}

export async function exportLocalD1(databasePath, outputPath, tables) {
  // readOnly prevents a wrong persistence path from creating an empty database.
  const db = new DatabaseSync(databasePath, { readOnly: true });
  let output;
  try {
    output = await open(outputPath, "wx", 0o600);
    db.exec("PRAGMA busy_timeout = 5000; BEGIN;");
    // Validate the complete application schema before producing any replacement SQL.
    for (const table of tables) {
      if (
        !db
          .prepare(
            "SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?",
          )
          .get(table)
      ) {
        throw new Error(`Missing backup table: ${table}`);
      }
    }
    for (const table of tables) {
      const columns = db
        .prepare(`PRAGMA table_info(${identifier(table)})`)
        .all();
      const names = columns.map(({ name }) => identifier(name));
      // SQLite serializes values itself, preserving integer precision and blobs.
      // Hex text also preserves embedded NULs/newlines and avoids SQL parser ambiguity.
      const values = names.map(
        (name) =>
          `CASE WHEN typeof(${name}) = 'text' THEN 'CAST(X''' || hex(${name}) || ''' AS TEXT)' ELSE quote(${name}) END`,
      );
      const statement = db.prepare(
        `SELECT ${values.map((sql, index) => `${sql} AS v${index}`).join(",")} FROM ${identifier(table)}`,
      );
      for (const row of statement.iterate()) {
        await output.write(
          `INSERT INTO ${identifier(table)} (${names.join(",")}) VALUES(${Object.values(row).join(",")});\n`,
        );
      }
    }
    db.exec("COMMIT;");
  } finally {
    db.close();
    await output?.close();
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const { unstable_readConfig } = await import("wrangler");
  const { BACKUP_TABLES } = await import("./backup-local-d1.mjs");
  const [configPath, databaseName, outputPath] = process.argv.slice(2);
  const config = unstable_readConfig({ config: configPath });
  const database = config.d1_databases.find(
    (d) => d.binding === databaseName || d.database_name === databaseName,
  );
  if (!database || database.remote)
    throw new Error("Expected a configured local D1 database.");
  const persistTo =
    process.env.LOCAL_D1_PERSIST_TO?.trim() ||
    resolve(dirname(configPath), ".wrangler/state");
  await exportLocalD1(
    localD1File(
      persistTo,
      database.preview_database_id || database.database_id || database.binding,
    ),
    outputPath,
    BACKUP_TABLES,
  );
  console.log(
    "[backup] Consistent local SQLite snapshot exported without workerd.",
  );
}
