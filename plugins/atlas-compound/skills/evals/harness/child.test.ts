// Children of a run: process groups that end whole, and output redacted before it is written.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { supervised } from "./child.ts";

let tmp = "";
// Every child runs on a throwaway home, state, cache and config.
const env = () => ({
  ...(process.env as Record<string, string>),
  HOME: tmp,
  XDG_STATE_HOME: join(tmp, "state"),
  XDG_CACHE_HOME: join(tmp, "cache"),
  XDG_CONFIG_HOME: join(tmp, "config"),
  ATLAS_CONFIG: join(tmp, "atlas.env"),
});
const sh = (script: string) => ["/bin/sh", "-c", script];
// A script that writes its process group's id under `name` and leaves a background process in it.
const group = (name: string) => `echo $$ > "${join(tmp, name)}.tmp"; mv "${join(tmp, name)}.tmp" "${join(tmp, name)}"; sleep 30 >/dev/null & `;
const started = async (name: string) => {
  while (!existsSync(join(tmp, name))) await Bun.sleep(20);
};
// The live processes of that group.
const left = (name: string) => {
  const id = Number(readFileSync(join(tmp, name), "utf8"));
  return spawnSync("ps", ["-eo", "pgid=,stat="], { encoding: "utf8" }).stdout.split("\n").filter((l) => Number(l.trim().split(/\s+/)[0]) === id && !/\sZ/.test(l));
};

beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), "evals-child-"));
});
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

test("no process of a child's group outlives its supervised body", async () => {
  for (const [label, body] of [["success", async () => "fine"], ["failure", async () => Promise.reject(new Error("body failed"))]] as const) {
    const done = supervised(sh(`${group(label)}sleep 30`), { stdio: "ignore", env: env() }, async () => {
      await started(label);
      return body();
    });
    await done.catch(() => undefined);
    expect([label, left(label)]).toEqual([label, []]);
  }
});
