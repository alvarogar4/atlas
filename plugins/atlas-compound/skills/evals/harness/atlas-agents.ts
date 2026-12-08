// Evals use the same worker in a checkout and in a separately installed plugin.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { Stop } from "./child.ts";

const install = "Evals need the atlas-agents plugin installed next to atlas-compound. Run `claude plugin install atlas-agents@atlas-marketplace`. In other agents, install it yourself.";

export async function loadRuntime(harness: string, config: string) {
  const plugins = resolve(harness, "../../../..");
  const entry = (root: string) => join(root, "skills/agents/tools/agents.mjs");
  const sibling = join(plugins, "atlas-agents");
  let roots = [sibling];
  if (basename(plugins) !== "plugins" || !existsSync(entry(sibling))) {
    const index = join(config, "plugins/installed_plugins.json");
    const listed = existsSync(index) ? JSON.parse(readFileSync(index, "utf8")).plugins : {};
    roots = Object.entries(listed ?? {}).filter(([id]) => id.startsWith("atlas-agents@"))
      .flatMap(([, records]) => Array.isArray(records) ? records.map((r) => r?.installPath).filter((p) => typeof p === "string" && isAbsolute(p)) : []);
  }
  for (const root of roots) {
    const main = entry(root);
    const adapter = join(dirname(main), "backends.mjs");
    if (!existsSync(main) || !existsSync(adapter)) continue;
    const runner = await import(pathToFileURL(main).href);
    if (runner.API !== 1) continue;
    const backends = await import(pathToFileURL(adapter).href);
    return { runner, backends };
  }
  throw new Error(install);
}

const { runner, backends } = await loadRuntime(import.meta.dir, process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"));
export const { AGENTS: adapters, BIN, canonical: canonicalAgent, SHELL, shellWords, unwrap } = backends;
export const { start, job, file, stop } = runner;

// Cancellation is complete before the caller reads the output or erases the trial's home.
export async function waitFor(jobs: string, id: string, signal: Stop) {
  for (;;) {
    const current = job(jobs, id);
    if (!current) throw new Error(`Missing atlas-agents job ${id}`);
    if (current.error?.kind === "worker-died") {
      await stop(jobs, id);
      return current;
    }
    if (!["queued", "running", "cancelling"].includes(current.status)) return current;
    if (signal.isSet) await stop(jobs, id);
    else await Bun.sleep(50);
  }
}

// A run killed outright leaves its detached jobs behind. The work-area lock excludes a live run.
export async function stopJobs(work: string): Promise<void> {
  const jobs = join(work, "jobs");
  if (!existsSync(jobs)) return;
  for (const name of readdirSync(jobs).filter((n) => n.endsWith(".json"))) {
    const id = name.slice(0, -5);
    const current = job(jobs, id);
    if (current && (!current.ended || current.status === "cancelling")) {
      await stop(jobs, id);
      if (job(jobs, id)?.status === "cancelling") throw new Error(`Job ${id} is still stopping. Run --cleanup again.`);
    }
  }
}
