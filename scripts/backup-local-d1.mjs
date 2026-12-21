import { execFile } from "node:child_process";
import { createReadStream, createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import {
  appendFile,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { tmpdir } from "node:os";

const execFileAsync = promisify(execFile);
const repositoryDirectory = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "..",
);

// Keep this list explicit. It prevents an accidental DELETE of Wrangler's
// metadata tables when refreshing the cloud backup database.
export const BACKUP_TABLES = [
  "bank_accounts",
  "bank_balance_snapshots",
  "bank_transaction_preferences",
  "bank_transactions",
  "cash_wallet_settings",
  "cash_withdrawal_preferences",
  "classification_categories",
  "classification_merchants",
  "classification_merchant_rules",
  "classification_merchant_product_rules",
  "classification_overrides",
  "classification_rules",
  "connector_settings",
  "credit_card_bills",
  "einvoice_sync_run_items",
  "einvoice_sync_runs",
  "exchange_rates",
  "investment_positions",
  "investment_position_cost_overrides",
  "investment_transactions",
  "investment_transaction_amount_overrides",
  "invoice_line_items",
  "invoice_merchant_overrides",
  "invoice_payment_accounts",
  "invoice_payment_account_rules",
  "invoice_transaction_preferences",
  "invoices",
  "manual_assets",
  "net_worth_history",
  "notification_preferences",
  "push_subscriptions",
  "scheduled_sync_batch_results",
  "scheduled_sync_batches",
  "sync_activity_changes",
  "sync_activity_details",
  "sync_activity_runs",
  "sync_jobs",
  "sync_schedule_settings",
  "sync_write_staging",
  "tdcc_sync_run_items",
  "tdcc_sync_runs",
];

const WRANGLER_METADATA_TABLES = new Set(["d1_migrations", "sqlite_sequence"]);

export function buildBackupClearSql() {
  return [
    "PRAGMA foreign_keys = OFF;",
    "PRAGMA defer_foreign_keys = ON;",
    ...BACKUP_TABLES.map((table) => `DELETE FROM \"${table}\";`),
  ].join("\n");
}

export function buildRestoreSql(localExport) {
  const dataSql = localExport
    .split(/\r?\n/)
    .filter((line) => {
      const match = line
        .trim()
        .match(/^(?:INSERT|REPLACE) INTO [\"`]?([^\"` (]+)[\"`]?/i);
      return !match || !WRANGLER_METADATA_TABLES.has(match[1]);
    })
    .join("\n")
    .trim();

  return `${buildBackupClearSql()}\n${dataSql}\nPRAGMA defer_foreign_keys = OFF;\nPRAGMA foreign_keys = ON;\n`;
}

function configPath(name, fallback) {
  return resolve(repositoryDirectory, process.env[name]?.trim() || fallback);
}

function localPersistArgs() {
  const persistTo = process.env.LOCAL_D1_PERSIST_TO?.trim();
  return persistTo ? ["--persist-to", persistTo] : [];
}

async function runWrangler(args) {
  const executable = resolve(
    repositoryDirectory,
    process.platform === "win32"
      ? "node_modules/wrangler/bin/wrangler.js"
      : "node_modules/.bin/wrangler",
  );
  const { stdout, stderr } = await execFileAsync(executable, args, {
    cwd: repositoryDirectory,
    env: {
      ...process.env,
      XDG_CONFIG_HOME:
        process.env.XDG_CONFIG_HOME ||
        join(repositoryDirectory, ".wrangler-config"),
    },
    maxBuffer: 16 * 1024 * 1024,
  });
  if (stdout.trim()) process.stdout.write(stdout);
  if (stderr.trim()) process.stderr.write(stderr);
}

export async function backupLocalD1({ confirm = false } = {}) {
  if (!confirm) {
    throw new Error(
      "This operation replaces the cloud backup database. Re-run with --confirm after checking both Wrangler configurations.",
    );
  }

  const localConfig = configPath(
    "LOCAL_WRANGLER_CONFIG",
    "apps/worker/wrangler.local.toml",
  );
  const remoteConfig = configPath(
    "REMOTE_WRANGLER_CONFIG",
    "wrangler.private.toml",
  );
  const localDatabase = process.env.LOCAL_D1_NAME?.trim() || "DB";
  const remoteDatabase = process.env.REMOTE_D1_NAME?.trim() || "DB";
  const workingDirectory = await mkdtemp(
    join(tmpdir(), "taiwan-fin-hub-backup-"),
  );
  const localExportPath = join(workingDirectory, "local-data.sql");
  const restorePath = join(workingDirectory, "restore.sql");

  try {
    console.log("[backup] Applying local migrations before export.");
    await runWrangler([
      "d1",
      "migrations",
      "apply",
      localDatabase,
      "--local",
      "--config",
      localConfig,
      ...localPersistArgs(),
    ]);

    console.log("[backup] Exporting local D1 data.");
    await execFileAsync(
      process.execPath,
      [
        join(repositoryDirectory, "scripts/export-local-d1.mjs"),
        localConfig,
        localDatabase,
        localExportPath,
      ],
      { cwd: repositoryDirectory, env: process.env, timeout: 120_000 },
    );
    if ((await stat(localExportPath)).size === 0) {
      throw new Error(
        "The local D1 export was empty; cloud backup was not changed.",
      );
    }
    // Stream the snapshot; do not retain another copy of the database in the watcher.
    await writeFile(restorePath, `${buildBackupClearSql()}\n`, { mode: 0o600 });
    await pipeline(
      createReadStream(localExportPath),
      createWriteStream(restorePath, { flags: "a" }),
    );
    await appendFile(
      restorePath,
      "PRAGMA defer_foreign_keys = OFF;\nPRAGMA foreign_keys = ON;\n",
    );

    console.log("[backup] Applying migrations to the cloud backup database.");
    await runWrangler([
      "d1",
      "migrations",
      "apply",
      remoteDatabase,
      "--remote",
      "--config",
      remoteConfig,
    ]);

    console.log(
      "[backup] Replacing cloud backup data from the local snapshot.",
    );
    await runWrangler([
      "d1",
      "execute",
      remoteDatabase,
      "--remote",
      "--file",
      restorePath,
      "--yes",
      "--config",
      remoteConfig,
    ]);
    console.log("[backup] Local D1 snapshot uploaded to the cloud backup.");
  } finally {
    await rm(workingDirectory, { recursive: true, force: true });
  }
}

export async function restoreCloudD1ToLocal({ confirm = false } = {}) {
  if (!confirm) {
    throw new Error(
      "This operation replaces the local primary database. Re-run with --confirm after checking both Wrangler configurations.",
    );
  }

  const localConfig = configPath(
    "LOCAL_WRANGLER_CONFIG",
    "apps/worker/wrangler.local.toml",
  );
  const remoteConfig = configPath(
    "REMOTE_WRANGLER_CONFIG",
    "wrangler.private.toml",
  );
  const localDatabase = process.env.LOCAL_D1_NAME?.trim() || "DB";
  const remoteDatabase = process.env.REMOTE_D1_NAME?.trim() || "DB";
  const workingDirectory = await mkdtemp(
    join(tmpdir(), "taiwan-fin-hub-restore-"),
  );
  const remoteExportPath = join(workingDirectory, "cloud-data.sql");
  const restorePath = join(workingDirectory, "restore.sql");

  try {
    console.log("[restore] Applying migrations to the local primary database.");
    await runWrangler([
      "d1",
      "migrations",
      "apply",
      localDatabase,
      "--local",
      "--config",
      localConfig,
      ...localPersistArgs(),
    ]);

    console.log("[restore] Exporting the cloud backup data.");
    await runWrangler([
      "d1",
      "export",
      remoteDatabase,
      "--remote",
      "--no-schema",
      "--output",
      remoteExportPath,
      "--skip-confirmation",
      "--config",
      remoteConfig,
    ]);

    const remoteExport = await readFile(remoteExportPath, "utf8");
    if (!remoteExport.trim()) {
      throw new Error(
        "The cloud backup export was empty; local D1 was not changed.",
      );
    }
    await writeFile(restorePath, buildRestoreSql(remoteExport), "utf8");

    console.log(
      "[restore] Replacing local primary data from the cloud snapshot.",
    );
    await runWrangler([
      "d1",
      "execute",
      localDatabase,
      "--local",
      "--file",
      restorePath,
      "--yes",
      "--config",
      localConfig,
      ...localPersistArgs(),
    ]);
    console.log("[restore] Cloud backup restored to local D1.");
  } finally {
    await rm(workingDirectory, { recursive: true, force: true });
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    await backupLocalD1({ confirm: process.argv.includes("--confirm") });
  } catch (error) {
    console.error(
      `[backup] ${error instanceof Error ? error.message : "Backup failed."}`,
    );
    process.exitCode = 1;
  }
}
