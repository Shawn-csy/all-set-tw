import { chmod, copyFile, mkdir, readFile } from "node:fs/promises";
import { dirname } from "node:path";

// OAuth refresh rotates credentials in the running sidecar. A stale checkout
// must not overwrite that newer production session during the next deployment.
export async function syncWranglerAuth(source, target) {
  let sourceText;
  try {
    sourceText = await readFile(source, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  try {
    const targetText = await readFile(target, "utf8");
    if (expiry(targetText) >= expiry(sourceText)) return;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  await mkdir(dirname(target), { recursive: true, mode: 0o700 });
  await copyFile(source, target);
  await chmod(target, 0o600);
}

function expiry(contents) {
  return (
    Date.parse(
      contents.match(/^expiration_time\s*=\s*"([^"]+)"/m)?.[1] ?? "",
    ) || 0
  );
}
