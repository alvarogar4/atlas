// What a review reads: the target (working tree or branch), the diff and the new files, inlined up to a size cap.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const HERE = path.dirname(new URL(import.meta.url).pathname);
export const SCHEMA_FILE = path.join(HERE, "review-schema.json");
const CAP = 256 * 1024;

function git(cwd, args) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`git ${args[0]} failed: ${(r.stderr || "").trim()}`);
  return r.stdout;
}
const has = (cwd, ref) => spawnSync("git", ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], { cwd }).status === 0;

function defaultBase(top) {
  const head = spawnSync("git", ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"], { cwd: top, encoding: "utf8" });
  const candidates = [head.status === 0 ? head.stdout.trim() : null, "origin/main", "main", "origin/master", "master"];
  const base = candidates.find((ref) => ref && has(top, ref));
  if (!base) throw new Error("no base branch found: pass --base <ref>");
  return base;
}

// scope auto: the working tree when it has changes, otherwise the branch against its base.
export function reviewTarget(cwd, { base, scope = "auto" }) {
  if (!["auto", "working-tree", "branch"].includes(scope)) throw new Error(`--scope must be auto, working-tree or branch`);
  const top = spawnSync("git", ["rev-parse", "--show-toplevel"], { cwd, encoding: "utf8" });
  if (top.status !== 0) throw new Error("not a git repository: a review needs one");
  const root = top.stdout.trim();
  if (base && !has(root, base)) throw new Error(`base ${base} is not a commit here`);
  const dirty = git(root, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]) !== "";
  if (base || scope === "branch" || (scope === "auto" && !dirty)) return { top: root, mode: "branch", base: base ?? defaultBase(root) };
  return { top: root, mode: "working-tree" };
}

export const describe = (t) => (t.mode === "branch" ? `the branch against ${t.base}` : "the uncommitted changes in the working tree");

function newFiles(top) {
  const out = [];
  for (const rel of git(top, ["ls-files", "--others", "--exclude-standard", "-z"]).split("\0").filter(Boolean)) {
    const st = fs.lstatSync(path.join(top, rel), { throwIfNoEntry: false });
    if (!st?.isFile() || st.size > CAP) { out.push(`New file ${rel} (not inlined: not a regular file or too large)`); continue; }
    const body = fs.readFileSync(path.join(top, rel));
    out.push(body.subarray(0, 8000).includes(0) ? `New binary file ${rel}` : `New file ${rel}:\n${body}`);
  }
  return out;
}

export function reviewContext(t) {
  const range = t.mode === "branch" ? [`${t.base}...HEAD`] : ["HEAD"];
  const diff = git(t.top, ["diff", "--no-color", "--no-ext-diff", ...range]);
  const added = t.mode === "branch" ? [] : newFiles(t.top);
  if (!diff.trim() && !added.length) throw new Error(`nothing to review in ${describe(t)}`);
  const body = [diff, ...added].join("\n");
  if (Buffer.byteLength(body) <= CAP) return body;
  const files = git(t.top, ["diff", "--name-status", ...range]) + added.map((a) => a.split("\n")[0]).join("\n");
  return `The change is too large to inline. Read these files yourself:\n${files}`;
}

export function reviewPrompt(kind, t, focus, context) {
  const values = { TARGET: describe(t), FOCUS: focus || "none: cover the whole change", CONTEXT: context };
  return fs.readFileSync(path.join(HERE, "prompts", `${kind}.md`), "utf8").replace(/\{\{(\w+)\}\}/g, (_, k) => values[k]);
}
