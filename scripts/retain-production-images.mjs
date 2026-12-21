import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const repo = "finance-worker-production";
const docker = (...args) =>
  execFileSync("docker", args, { encoding: "utf8" }).trim();

export function expired(images, protectedIds) {
  const keep = new Set(protectedIds);
  const candidates = images.filter(({ tag }) =>
    /^(local-\d{13}|[0-9a-f]{12})$/.test(tag),
  );
  candidates.sort((a, b) => Date.parse(b.created) - Date.parse(a.created));
  const previous = [...new Set(candidates.map((row) => row.id))]
    .filter((id) => !keep.has(id))
    .slice(0, 3);
  return candidates.filter(
    (row) => !keep.has(row.id) && !previous.includes(row.id),
  );
}

export function retainImages(apply = false) {
  const current = docker(
    "inspect",
    "--type",
    "container",
    "finance",
    "--format",
    "{{.Image}} {{.State.Health.Status}}",
  );
  const [id, status] = current.split(" ");
  if (
    status !== "healthy" ||
    docker("image", "inspect", repo + ":latest", "--format", "{{.Id}}") !== id
  )
    throw new Error("Unverified release");
  const refs = docker("image", "ls", repo, "--format", "{{.Tag}}")
    .split("\n")
    .filter((tag) => tag !== "<none>" && tag);
  const images = refs.map((tag) => {
    const [id, created] = docker(
      "image",
      "inspect",
      repo + ":" + tag,
      "--format",
      "{{.Id}} {{.Created}}",
    ).split(" ");
    return { tag, id, created };
  });
  const containers = docker("ps", "-aq", "--no-trunc")
    .split("\n")
    .filter(Boolean);
  const used = docker(
    "inspect",
    "--type",
    "container",
    "--format",
    "{{.Image}}",
    ...containers,
  ).split("\n");
  for (const row of expired(images, [id, ...used])) {
    const ref = repo + ":" + row.tag;
    console.log(apply ? "Removing" : "Would remove", ref);
    if (
      apply &&
      docker("image", "inspect", ref, "--format", "{{.Id}}") === row.id
    )
      docker("image", "rm", ref);
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  retainImages(process.argv[2] === "--apply");
