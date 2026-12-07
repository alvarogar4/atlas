// What the run-side tests share: a throwaway home, state, cache and config, git kept off your own
// config, and a credential-shaped token built at run time.
import { afterAll, beforeAll } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const token = () => ["gh", "p_", "a1B2".repeat(9)].join("");

// Your environment without the variables that point git at a repository.
export function cleanEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !["GIT_DIR", "GIT_INDEX_FILE", "GIT_WORK_TREE"].includes(k)) env[k] = v;
  return env;
}

// A throwaway world for one test file, made before its own setup and removed after; returns its folder.
export function world(name: string): () => string {
  let tmp = "";
  const saved = { ...process.env };
  beforeAll(() => {
    tmp = realpathSync(mkdtempSync(join(tmpdir(), `${name}-`)));
    for (const k of Object.keys(process.env)) if (k.startsWith("ATLAS_") || ["CODEX_HOME", "GROK_HOME", "CLAUDE_CONFIG_DIR"].includes(k)) delete process.env[k];
    mkdirSync(join(tmp, "home"));
    Object.assign(process.env, {
      HOME: join(tmp, "home"), XDG_STATE_HOME: join(tmp, "state"), XDG_CACHE_HOME: join(tmp, "cache"), XDG_CONFIG_HOME: join(tmp, "config"),
      ATLAS_CONFIG: join(tmp, "atlas.env"), GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
    });
    writeFileSync(join(tmp, "atlas.env"), "ATLAS_MACHINE=box-a\n");
  });
  afterAll(() => {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
    rmSync(tmp, { recursive: true, force: true });
  });
  return () => tmp;
}
