// Pin each adapter's arguments, stdin and input errors with invented requests and a fake Codex.
import { afterAll, beforeAll, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AGENTS } from "./backends.mjs";

let bin, originalPath, originalGrokHome;
beforeAll(() => {
  bin = fs.mkdtempSync(path.join(os.tmpdir(), "commands-"));
  fs.writeFileSync(path.join(bin, "codex"), `#!/bin/sh
[ "$*" = "--disable plugins --disable apps mcp list --json" ] || exit 1
echo '[{"name":"fixture-server","enabled":true}]'
`, { mode: 0o755 });
  originalPath = process.env.PATH;
  originalGrokHome = process.env.GROK_HOME;
  process.env.PATH = bin;
  process.env.GROK_HOME = "/fixture/grok-home";
});
afterAll(() => {
  process.env.PATH = originalPath;
  if (originalGrokHome === undefined) delete process.env.GROK_HOME;
  else process.env.GROK_HOME = originalGrokHome;
  fs.rmSync(bin, { recursive: true, force: true });
});

const request = {
  prompt: "Count the pier lamps.", promptFile: "/fixture/prompt.txt", outFile: "/fixture/answer.txt",
  cwd: "/tmp", repo: ["/fixture/pier"], // MCP discovery needs an existing cwd.
};
const tasks = [
  ["task read-only unboxed", {}],
  ["task read-only boxed", { boxed: true }],
  ["task write", { write: true }],
  ["task resume", { resume: "session-7" }],
  ["task schema", { schema: '{"type":"object"}', schemaFile: "/fixture/schema.json" }],
];
const reviews = [
  ["native review branch", { native: true, target: { mode: "branch", base: "main" } }],
  ["native review working-tree", { native: true, target: { mode: "working-tree" } }],
];
const overrides = [
  ["", {}], [" model", { model: "fixture-model" }], [" effort", { effort: "high" }],
  [" model+effort", { model: "fixture-model", effort: "high" }],
];

for (const [agent, adapter] of Object.entries(AGENTS)) {
  for (const [mode, options] of agent === "codex" ? [...tasks, ...reviews] : tasks) {
    for (const [suffix, flags] of overrides) {
      test(`${agent} ${mode}${suffix}`, () => {
        expect(adapter.command({ ...request, ...options, ...flags })).toMatchSnapshot();
      });
    }
  }
}

test("grok task read-only under /tmp", () => {
  const repo = [path.join(fs.realpathSync("/tmp"), "pier")];
  expect(() => AGENTS.grok.command({ ...request, repo })).toThrowErrorMatchingSnapshot();
});

test("agy task prompt over 120 KiB", () => {
  const prompt = "é".repeat(60 * 1024) + "x"; // 120 KiB plus one byte in UTF-8.
  expect(() => AGENTS.agy.command({ ...request, prompt })).toThrowErrorMatchingSnapshot();
});

for (const [agent, adapter] of Object.entries(AGENTS)) {
  for (const [suffix, flags] of overrides) {
    for (const pluginDir of [undefined, "/fixture/plugin"]) for (const addDir of [undefined, "/fixture/work"]) {
      test(`${agent} full${suffix}${pluginDir ? " pluginDir" : ""}${addDir ? " addDir" : ""}`, () => {
        expect(adapter.command({ ...request, mode: "full", ...flags, pluginDir, addDir, settings: "{}" })).toMatchSnapshot();
      });
    }
  }
  if (["codex", "claude"].includes(agent)) test(`${agent} bare`, () => {
    expect(adapter.command({ ...request, mode: "bare", model: "fixture-model", settings: "{}" })).toMatchSnapshot();
  });
}
