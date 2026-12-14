// Checks for newer.ts. Run: `bun test` in this folder.
import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Lookup, main, missedNewer, noteDate, Qmd } from "./newer.ts";

const root = mkdtempSync(join(tmpdir(), "newer-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const brain = join(root, "brain");
mkdirSync(join(brain, "inbox"), { recursive: true });
writeFileSync(join(brain, "inbox", "old.md"), `---\ndescription: ${"x".repeat(300 * 1024)}\nupdated: 2030-01-01\n---\nold\n`);
writeFileSync(join(brain, "inbox", "new.md"), "---\nupdated: 2030-06-01\n---\nnew\n");
const calls = join(root, "calls.txt");
const qmd = join(root, "qmd"); // ranks the newer note above the older one, and logs each call
writeFileSync(qmd, `#!/bin/sh\nprintf '%s\\n' "$*" >> '${calls}'\ncase "$1" in\n  collection) echo "  Path: ${brain}" ;;\n`
  + `  query|search) echo "qmd://notes/inbox/new.md"; echo "qmd://notes/inbox/old.md"; echo "qmd://other/x.md" ;;\nesac\n`, { mode: 0o755 });
const row = (minute: number, kind: string, query: string | null, paths: string[] | null, agent = "claude") =>
  ({ agent, session: "s", ts: `2030-07-01 10:0${minute}:00`, kind, query, paths });
const search = row(1, "qmd_query", "acme price", null), readOld = row(2, "read", null, ["inbox/old.md"]);

test("a newer note the session read, before the search or after, is not flagged; a note's date is its front matter's", () => {
  const flagged = (rows: Lookup[]) => missedNewer(new Map([["s", rows]]), new Qmd(qmd, brain, 0), brain, 20)[0].map((flag) => flag[5]);
  expect(flagged([search, readOld])).toEqual(["inbox/new.md"]);
  expect(flagged([row(0, "read", null, ["inbox/new.md"]), search, readOld])).toEqual([]);
  expect(flagged([search, readOld, row(3, "read", null, ["inbox/new.md"])])).toEqual([]);
  expect([noteDate(brain, "inbox/old.md"), noteDate(brain, "missing.md")]).toEqual(["2030-01-01", ""]);
});

test("the rows on stdin: each session's searches rerun through QMD's read-only commands, at most --max-queries", async () => {
  const saved = [process.env.ATLAS_QMD_CMD, process.env.ATLAS_BRAIN_PATH, process.env.ATLAS_CONFIG];
  process.env.ATLAS_CONFIG = join(root, "missing.env");
  delete process.env.ATLAS_QMD_CMD;
  delete process.env.ATLAS_BRAIN_PATH;
  const input = JSON.stringify([search, readOld, { ...search, session: "t", agent: "codex", kind: "grep", query: "acme" }, { ...readOld, session: "t", agent: "codex" }]);
  try {
    expect((await main(["--delay", "0"], input))[0]).toBe(1);
    [process.env.ATLAS_QMD_CMD, process.env.ATLAS_BRAIN_PATH] = [qmd, brain];
    const [status, text] = await main(["--delay", "0"], input);
    const rows = text.split("\n").filter((line) => line.startsWith("| 2"));
    expect([status, text.split("\n")[0], rows.map((r) => r.split(" | ")[1])]).toEqual([0, "## Missed newer notes (2 in 2 queries rechecked)", ["claude", "codex"]]);
    expect([...new Set(readFileSync(calls, "utf8").trim().split("\n").map((line) => line.split(" ")[0]))].sort()).toEqual(["collection", "query", "search"]);
    expect((await main(["--delay", "0", "--max-queries", "1"], input))[1].split("\n")[0]).toBe("## Missed newer notes (1 in 1 queries rechecked)");
    expect([(await main([], "not json"))[0], (await main([], "[null]"))[0], (await main([], "[[1]]"))[0]]).toEqual([2, 2, 2]);
    expect(await main([], "")).toEqual([0, "## Missed newer notes: no lookups on stdin, nothing rechecked\n"]); // never a clean-looking check
  } finally {
    for (const [i, key] of ["ATLAS_QMD_CMD", "ATLAS_BRAIN_PATH", "ATLAS_CONFIG"].entries()) {
      if (saved[i] === undefined) delete process.env[key];
      else process.env[key] = saved[i];
    }
  }
});
