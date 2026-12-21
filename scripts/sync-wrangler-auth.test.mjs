import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { syncWranglerAuth } from "./sync-wrangler-auth.mjs";

describe("production Wrangler OAuth", () => {
  it("preserves a newer rotated production session and accepts a fresh login", async () => {
    const dir = await mkdtemp(join(tmpdir(), "wrangler-auth-test-"));
    const source = join(dir, "source.toml"),
      target = join(dir, "config/default.toml");
    const older =
      'expiration_time = "2026-10-01T00:00:00Z"\noauth_token = "old-test-token"\n';
    const newer =
      'expiration_time = "2026-11-01T00:00:00Z"\noauth_token = "new-test-token"\n';
    try {
      await syncWranglerAuth(source, target); // No checkout auth is allowed.
      await writeFile(source, older);
      await syncWranglerAuth(source, target);
      expect(await readFile(target, "utf8")).toBe(older);
      await writeFile(target, newer);
      await syncWranglerAuth(source, target);
      expect(await readFile(target, "utf8")).toBe(newer);
      await writeFile(target, older);
      await writeFile(source, newer);
      await syncWranglerAuth(source, target);
      expect(await readFile(target, "utf8")).toBe(newer);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
