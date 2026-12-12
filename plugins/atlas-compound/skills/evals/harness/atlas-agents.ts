// Evals use the same worker in a checkout and in a separately installed plugin.
import { existsSync, readdirSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { Stop } from "./child.ts";

const install = "Evals need the atlas-agents plugin installed next to atlas-compound. Run `claude plugin install atlas-agents@atlas-marketplace`. In other agents, ask the user to install it.";

const entry = (root: string) => join(root, "skills/agents/tools/agents.mjs");

// A checkout has plugins/atlas-agents; an install has <marketplace>/atlas-agents/<version>, newest first.
function runtimeRoots(harness: string): string[] {
  const up = resolve(harness, "../../../..");
  const cache = join(dirname(up), "atlas-agents");
  const versions = existsSync(cache) ? readdirSync(cache).sort((a, b) => b.localeCompare(a, "en", { numeric: true })) : [];
  return [join(up, "atlas-agents"), ...versions.map((version) => join(cache, version))];
}

export async function loadRuntime(harness: string) {
  for (const root of runtimeRoots(harness)) {
    if (!existsSync(entry(root))) continue;
    const runner = await import(pathToFileURL(entry(root)).href);
    if (runner.API !== 1) continue;
    const sibling = (name: string) => import(pathToFileURL(join(dirname(entry(root)), name)).href);
    return { runner, streams: await sibling("streams.mjs"), backends: await sibling("backends.mjs") };
  }
  throw new Error(install);
}

const { runner, streams, backends } = await loadRuntime(import.meta.dir);
// atlas-agents before 1.1.2 takes one plugin folder: a run with dependencies needs a later one for Claude Code.
export const pluginDirs = backends.AGENTS.claude.command({ mode: "full", prompt: "", pluginDir: ["/a", "/b"] }).args.includes("/b");
export const { piece, recordLines, SHELL, shellWords, unwrap } = streams;
export const { start, job, file, stop } = runner;
// The harness names Antigravity `antigravity`, as its results always have; atlas-agents names it `agy`.
export const cli = (agent: string): string => (agent === "antigravity" ? "agy" : agent);

// Cancellation is complete before the caller reads the output or erases the trial's home.
export async function waitFor(jobs: string, id: string, signal: Stop) {
  for (;;) {
    const current = job(jobs, id);
    if (!current) throw new Error(`Missing atlas-agents job ${id}`);
    if (current.error?.kind === "worker-died") await stop(jobs, id); // and the job, failed, is returned
    if (!["queued", "running", "cancelling"].includes(current.status)) return current;
    // A queued worker has no recorded pid yet. It must see the stop before we remove its files.
    if (signal.isSet && current.status !== "queued") await stop(jobs, id);
    else await Bun.sleep(50);
  }
}

async function stopUnfinished(jobs: string, id: string): Promise<void> {
  const current = job(jobs, id);
  if (current && (!current.ended || current.status === "cancelling")) {
    await stop(jobs, id);
    if (job(jobs, id)?.status === "cancelling") throw new Error(`Job ${id} is still stopping. Run --cleanup again.`);
  }
}

export async function removeJob(jobs: string, id: string): Promise<void> {
  await stopUnfinished(jobs, id);
  for (const name of readdirSync(jobs)) if (name.startsWith(id + ".")) rmSync(join(jobs, name));
}

// A run killed outright leaves its detached jobs behind. The work-area lock excludes a live run.
export async function stopJobs(work: string): Promise<void> {
  const jobs = join(work, "jobs");
  if (!existsSync(jobs)) return;
  for (const name of readdirSync(jobs).filter((n) => n.endsWith(".json"))) await stopUnfinished(jobs, name.slice(0, -5));
}
