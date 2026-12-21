// Run inside the Linux production image, without production volumes or secrets.
import { readFileSync, readdirSync } from "node:fs";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";

const requests = Number(process.env.MEMORY_TEST_REQUESTS || 60000);
const withD1 = process.env.MEMORY_TEST_D1 === "true";
if (!Number.isSafeInteger(requests) || requests < 5000 || requests % 5 !== 0) {
  throw new Error(
    "MEMORY_TEST_REQUESTS must be at least 5000 and divisible by 5.",
  );
}
const runtime = new Miniflare(
  convertV4MiniflareOptions({
    host: "127.0.0.1",
    port: 0,
    cf: false,
    modules: true,
    ...(withD1 ? { d1Databases: { DB: "memory-test" } } : {}),
    script: withD1
      ? 'export default { async fetch(request, env) { await env.DB.prepare("SELECT 1").first(); return new Response("ok"); } }'
      : 'export default { fetch() { return new Response("ok"); } }',
  }),
);
try {
  const url = await runtime.ready;
  sample(0);
  for (let completed = 5; completed <= requests; completed += 5) {
    await Promise.all(
      Array.from({ length: 5 }, async () => {
        const response = await fetch(url, {
          signal: AbortSignal.timeout(10000),
        });
        if (!response.ok || (await response.text()) !== "ok")
          throw new Error("Memory test request failed.");
      }),
    );
    if (completed % 5000 === 0 || completed === requests) sample(completed);
  }
} finally {
  await runtime.dispose();
}

function sample(completed) {
  for (const pid of readdirSync("/proc").filter((value) =>
    /^\d+$/.test(value),
  )) {
    try {
      if (readFileSync(`/proc/${pid}/comm`, "utf8").trim() !== "workerd")
        continue;
      const rss = Number(
        readFileSync(`/proc/${pid}/status`, "utf8").match(
          /VmRSS:\s+(\d+)/,
        )?.[1],
      );
      console.log(
        JSON.stringify({
          completed,
          withD1,
          workerdRssMiB: Math.round(rss / 1024),
        }),
      );
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
}
