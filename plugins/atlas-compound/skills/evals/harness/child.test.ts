// Children of a run: process groups that end whole, and output redacted before it is written.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { redact } from "../../setup/tools/redact.ts";
import { capture, Stop, supervised } from "./child.ts";

let tmp = "";
const token = () => "gh" + "p_" + "a1B2".repeat(9);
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
const plain = () => ({ push: (line: string) => redact(line, false), end: () => "" });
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

test("each line keeps its arrival time", async () => {
  const base = join(tmp, "timed");
  const result = await capture(sh("printf 'one\\n'; sleep .15; printf 'two'"), tmp, env(), base, 5, new Stop(), plain());
  const offsets = readFileSync(`${base}.times`, "utf8").trim().split("\n").map(Number);
  expect([result.status, readFileSync(`${base}.jsonl`, "utf8"), offsets.length]).toEqual(["ok", "one\ntwo", 2]);
  expect(offsets[1] - offsets[0]).toBeGreaterThanOrEqual(0.08);
});

test("a credential in a child's output never reaches its files, while it runs or after", async () => {
  const [base, gate, t] = [join(tmp, "live"), join(tmp, "live-gate"), token()];
  const script = `printf '%s\\n' 'password=Hunter2-Q7 and ${t}'; printf '%s\\n' 'token ${t}' >&2; touch ${gate}.ready; while [ ! -e ${gate} ]; do sleep .05; done`;
  const running = capture(sh(script), tmp, env(), base, 10, new Stop(), plain());
  while (!existsSync(`${gate}.ready`)) await Bun.sleep(20);
  await Bun.sleep(100);
  const files = () => readFileSync(`${base}.jsonl`, "utf8") + readFileSync(`${base}.stderr`, "utf8");
  const during = files();
  writeFileSync(gate, "");
  expect((await running).status).toBe("ok");
  for (const text of [during, files()]) expect([text.includes(t), text.includes("Hunter2"), text.includes("[redacted]")]).toEqual([false, false, true]);
});

test("statuses: timeout, quota, error, a CLI that is not installed", async () => {
  const run = (script: string, name: string, limit = 5) => capture(sh(script), tmp, env(), join(tmp, name), limit, new Stop(), plain());
  expect(await run("sleep 30", "silent", 0.5)).toMatchObject({ status: "timeout", rc: -15 });
  expect((await run("echo 'HTTP 402: insufficient funds' >&2; exit 1", "quota")).status).toBe("quota");
  expect(await run("exit 7", "bad")).toMatchObject({ status: "error", rc: 7 });
  const absent = await capture(["/no/such/cli"], tmp, env(), join(tmp, "absent"), 5, new Stop(), plain());
  expect([absent.status, absent.rc, readFileSync(join(tmp, "absent.stderr"), "utf8")]).toEqual(["error", 127, "/no/such/cli: command not found\n"]);
});

test("no process of a child's group outlives its success, its failure, the run's stop or its own exit", async () => {
  for (const [label, body] of [["success", async () => "fine"], ["failure", async () => Promise.reject(new Error("body failed"))]] as const) {
    const done = supervised(sh(`${group(label)}sleep 30`), { stdio: "ignore", env: env() }, async () => {
      await started(label);
      return body();
    });
    await done.catch(() => undefined);
    expect([label, left(label)]).toEqual([label, []]);
  }
  const stop = new Stop();
  const running = capture(sh(`${group("stop")}sleep 30`), tmp, env(), join(tmp, "stopped"), 30, stop, plain());
  await started("stop");
  stop.set();
  expect([(await running).status, left("stop")]).toEqual(["timeout", []]);
  // A grandchild that closed its output and outlived the CLI.
  const orphan = await capture(sh(`${group("orphan")}echo done`), tmp, env(), join(tmp, "orphan-out"), 10, new Stop(), plain());
  expect([orphan.status, left("orphan")]).toEqual(["ok", []]);
});
