// What a review reads: the target (working tree or branch), the diff and the new files, inlined up to a size cap.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export const SCHEMA_FILE = path.join(import.meta.dir, "review-schema.json");
const SCHEMA = JSON.parse(fs.readFileSync(SCHEMA_FILE, "utf8"));

// Reads only: no optional index writes, no filesystem monitor, no text converters.
function git(cwd, args) {
  const r = spawnSync("git", ["-c", "core.fsmonitor=false", ...args], { cwd, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" } });
  if (r.status !== 0) throw new Error(`git ${args[0]} failed: ${(r.stderr || "").trim()}`);
  return r.stdout;
}
const has = (cwd, ref) => spawnSync("git", ["rev-parse", "--verify", "--quiet", "--end-of-options", `${ref}^{commit}`], { cwd }).status === 0;

function defaultBase(top) {
  const head = spawnSync("git", ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"], { cwd: top, encoding: "utf8" });
  const base = [head.status === 0 ? head.stdout.trim() : null, "origin/main", "main", "origin/master", "master"].find((ref) => ref && has(top, ref));
  if (!base) throw new Error("no base branch found: pass --base <ref>");
  return base;
}

// scope auto: the working tree when it has changes (new files count), otherwise the branch against its base.
export function reviewTarget(cwd, { base, scope = "auto" }) {
  if (!["auto", "working-tree", "branch"].includes(scope)) throw new Error("--scope must be auto, working-tree or branch");
  if (base !== undefined && (!base || scope === "working-tree")) throw new Error(base ? "--base reviews a branch: drop --scope working-tree" : "--base needs a ref");
  const top = spawnSync("git", ["rev-parse", "--show-toplevel"], { cwd, encoding: "utf8" });
  if (top.status !== 0) throw new Error("not a git repository: a review needs one");
  const root = top.stdout.trim();
  if (base && !has(root, base)) throw new Error(`base ${base} is not a commit here`);
  const dirty = git(root, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]) !== "";
  if (base || scope === "branch" || (scope === "auto" && !dirty)) return { top: root, mode: "branch", base: base ?? defaultBase(root) };
  return { top: root, mode: "working-tree" };
}

export const describe = (t) => (t.mode === "branch" ? `the branch against ${t.base}` : "the uncommitted changes in the working tree");

// New files are opened without following links, and checked on the opened file itself.
function newFile(top, rel, cap) {
  let fd;
  try { fd = fs.openSync(path.join(top, rel), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK); } catch { return `New file ${rel} (not inlined: a link or unreadable)`; }
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.size > cap) return `New file ${rel} (not inlined: not a regular file, or too large)`;
    const body = Buffer.alloc(st.size);
    fs.readSync(fd, body, 0, st.size, 0);
    return body.subarray(0, 8000).includes(0) ? `New binary file ${rel}` : `New file ${rel}:\n${body}`;
  } finally { fs.closeSync(fd); }
}

// Over the cap, the diff is cut at a line and the prompt names the files it shows in part or not at all.
export function reviewContext(t, cap) {
  const range = t.mode === "branch" ? [`${t.base}...HEAD`] : ["HEAD"];
  const diff = git(t.top, ["diff", "--no-color", "--no-ext-diff", "--no-textconv", ...range]);
  const untracked = t.mode === "branch" ? [] : git(t.top, ["ls-files", "--others", "--exclude-standard", "-z"]).split("\0").filter(Boolean);
  const added = untracked.map((rel) => newFile(t.top, rel, cap));
  if (!diff.trim() && !added.length) throw new Error(`nothing to review in ${describe(t)}`);
  const body = [diff, ...added].join("\n");
  if (Buffer.byteLength(body) <= cap) return body;
  const cut = Buffer.from(body).subarray(0, cap).toString();
  const shown = cut.slice(0, cut.lastIndexOf("\n"));
  const heads = [...shown.matchAll(/^(?:diff --git a\/.* b\/(.*)|New file (.*):)$/gm)].map((m) => m[1] ?? m[2]);
  const whole = new Set(heads.slice(0, -1));
  const missing = [...git(t.top, ["diff", "--name-only", ...range]).split("\n"), ...untracked].filter((f) => f && !whole.has(f));
  const list = missing.slice(0, 100).join(", ") + (missing.length > 100 ? ` and ${missing.length - 100} more` : "");
  return `${shown}\n\n[The change is larger than ${cap / 1024} KiB and was cut here. Shown in part or not at all: ${list}. Read those files before you judge them.]`;
}

export function reviewPrompt(kind, t, focus, context) {
  const values = { TARGET: describe(t), FOCUS: focus || "none: cover the whole change", CONTEXT: context };
  return fs.readFileSync(path.join(import.meta.dir, "prompts", `${kind}.md`), "utf8").replace(/\{\{(\w+)\}\}/g, (_, k) => values[k]);
}

// The findings object, checked field by field against review-schema.json.
export function validReview(v) {
  const p = SCHEMA.properties, f = p.findings.items.properties;
  const str = (x) => typeof x === "string" && x.trim() !== "";
  const only = (o, keys) => Object.keys(o).every((k) => k in keys);
  return Boolean(v) && only(v, p) && p.verdict.enum.includes(v.verdict) && str(v.summary) && Array.isArray(v.findings) && v.findings.every((x) =>
    x && only(x, f) && f.severity.enum.includes(x.severity) && ["title", "file", "detail", "fix"].every((k) => str(x[k])) && Number.isInteger(x.line));
}
