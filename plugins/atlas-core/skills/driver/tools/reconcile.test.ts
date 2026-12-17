// reconcile.sh against a local bare remote and a stand-in for gh: what it pushes, where, and what it
// leaves alone. The stand-in logs every call and answers from fixture files; real GitHub is never called.
import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SCRIPT = join(import.meta.dir, "reconcile.sh");
setDefaultTimeout(60_000); // one test runs the script up to a dozen times
const TODAY = new Date().toLocaleDateString("sv-SE"); // YYYY-MM-DD, local, as `date +%Y-%m-%d`
const TITLE = `Reconcile notes with their sources (${TODAY})`;
const BRANCH = `atlas/reconcile-${TODAY}`;
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().replace(/\.\d+Z$/, "Z");

const GH = `#!/bin/sh
printf '%s\\n' "$*" >> "$GH_LOG"
case "$1 $2" in
  "repo view") cat "$GH_FIX/view" ;;
  "api "*) f="$GH_FIX/people.$(printf '%s' "$2" | cut -d/ -f2-3 | tr / .)"; [ -f "$f" ] || f="$GH_FIX/people"; cat "$f" ;;
  "pr list") case " $* " in *" --state open "*) cat "$GH_FIX/open" ;; *) cat "$GH_FIX/closed" ;; esac ;;
  "pr create")
    case " $* " in *" --draft "*) [ ! -f "$GH_FIX/no-drafts" ] || { echo "Draft pull requests are not supported in this repository." >&2; exit 1; } ;; esac
    [ ! -f "$GH_FIX/create-fails" ] || { echo "GraphQL: something went wrong" >&2; exit 1; }
    echo "https://github.com/acme/notes/pull/7" ;;
  *) echo "unexpected gh $*" >&2; exit 64 ;;
esac
`;

let world: string;
let env: Record<string, string>;
const fix = (name: string, text: string) => writeFileSync(join(world, "fix", name), text);
const ghLog = () => (existsSync(join(world, "gh.log")) ? readFileSync(join(world, "gh.log"), "utf8").trim().split("\n") : []);

function git(cwd: string, args: string[], extra: Record<string, string> = {}): string {
  const r = Bun.spawnSync(["git", ...args], { cwd, env: { ...env, ...extra } });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
  return r.stdout.toString().trim();
}
function run(...args: string[]) {
  const r = Bun.spawnSync(["sh", SCRIPT, ...args], { cwd: world, env });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
}
const field = (out: string, key: string) => out.split("\n").filter((l) => l.startsWith(`${key}\t`)).map((l) => l.slice(key.length + 1));

// A bare remote with one commit on `main`, and the path of a seed clone to add history from.
function remote(name: string, files: Record<string, string> = { "index.md": "- [[old]]\n", "old.md": "old\n" }): [string, string] {
  const bare = join(world, "remotes", `${name}.git`);
  const seed = join(world, "seeds", name);
  mkdirSync(bare, { recursive: true });
  git(bare, ["init", "-q", "--bare", "-b", "main"]);
  git(world, ["clone", "-q", bare, seed]);
  git(seed, ["checkout", "-q", "-b", "main"]);
  for (const [path, text] of Object.entries(files)) writeFileSync(join(seed, path), text);
  git(seed, ["add", "-A"]);
  git(seed, ["commit", "-q", "-m", "first"]);
  git(seed, ["push", "-q", "origin", "main"]);
  return [bare, seed];
}
// A clone whose origin reads as a GitHub URL and resolves to the local bare repository.
function clone(bare: string, dest: string, url: string): string {
  git(world, ["clone", "-q", bare, dest]);
  git(dest, ["remote", "set-url", "origin", url]);
  if (url.includes("github.com")) git(dest, ["config", `url.${bare}.insteadOf`, url]);
  return realpathSync(dest);
}
// What a run must leave as it was in the user's checkout.
const checkout = (root: string) => [git(root, ["status", "--porcelain"]), git(root, ["rev-parse", "--abbrev-ref", "HEAD"]), git(root, ["rev-parse", "HEAD"]), git(root, ["branch", "--list"])].join("\n--\n");
const leftovers = () => readdirSync(join(world, "tmp")).filter((n) => n.startsWith("atlas-reconcile."));

let bare: string;
let seed: string;
let brain: string;

beforeEach(() => {
  world = realpathSync(mkdtempSync(join(tmpdir(), "reconcile-test-")));
  for (const d of ["bin", "fix", "tmp", "home"]) mkdirSync(join(world, d));
  writeFileSync(join(world, "bin", "gh"), GH);
  chmodSync(join(world, "bin", "gh"), 0o755);
  env = {
    PATH: `${join(world, "bin")}:${process.env.PATH}`, HOME: join(world, "home"), TMPDIR: join(world, "tmp"),
    GH_LOG: join(world, "gh.log"), GH_FIX: join(world, "fix"),
    GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com",
  };
  fix("view", "PRIVATE false\n"); fix("people", "1\n"); fix("open", ""); fix("closed", "");
  [bare, seed] = remote("notes");
  brain = clone(bare, join(world, "brain"), "https://github.com/acme/notes.git");
  // Unsaved work in the user's checkout: a changed file, a staged file and an untracked one.
  writeFileSync(join(brain, "index.md"), "mine, not saved\n");
  writeFileSync(join(brain, "staged.md"), "staged\n");
  git(brain, ["add", "staged.md"]);
  writeFileSync(join(brain, "untracked.md"), "untracked\n");
});
afterEach(() => rmSync(world, { recursive: true, force: true }));

function opened(root = brain) {
  const r = run("open", root);
  expect(r.code).toBe(0);
  const w = field(r.out, "worktree")[0];
  return { ...r, w, dir: w.replace(/\/w$/, ""), body: field(r.out, "text")[0] };
}
const edit = (w: string) => { writeFileSync(join(w, "index.md"), "- [[new]]\n"); writeFileSync(join(w, "new.md"), "new\n"); };

test("repos lists the brain and each project that is a repository of its own, and says what it left out", () => {
  const [alpha] = remote("alpha");
  mkdirSync(join(brain, "projects", "plain"), { recursive: true });
  clone(alpha, join(brain, "projects", "alpha"), "git@github.com:acme/alpha.git");
  clone(alpha, join(brain, "projects", "twin"), "https://github.com/acme/alpha");
  clone(alpha, join(brain, "projects", "elsewhere"), "https://gitlab.com/acme/alpha.git");
  mkdirSync(join(brain, "projects", "local"));
  git(join(brain, "projects", "local"), ["init", "-q"]);
  clone(alpha, join(world, "outside"), "https://github.com/acme/outside.git");
  symlinkSync(join(world, "outside"), join(brain, "projects", "link"));
  symlinkSync(brain, join(world, "brain-link"));
  fix("people.acme.alpha", "2\n");

  const r = run("repos", join(world, "brain-link") + "/");
  expect(r.code).toBe(0);
  expect(r.out.trim().split("\n")).toEqual([
    `${brain}\tacme/notes\town`,
    `${brain}/projects/alpha\tacme/alpha\tshared`,
    `skipped\t${brain}/projects/elsewhere\tno origin remote on GitHub`,
    `skipped\t${brain}/projects/link\ta link to a folder outside the brain`,
    `skipped\t${brain}/projects/local\tno origin remote on GitHub`,
    `skipped\t${brain}/projects/twin\ta second copy of acme/alpha`,
  ]);
});

test("a repository is the user's own only when GitHub says it is private, a person's and has one collaborator", () => {
  const audience = () => run("repos", brain).out.trim().split("\t")[2];
  expect(audience()).toBe("own");
  fix("people", "2\n"); expect(audience()).toBe("shared");
  fix("people", "1\n"); fix("view", "PRIVATE true\n"); expect(audience()).toBe("shared");
  fix("view", "PUBLIC false\n"); expect(audience()).toBe("shared");
  rmSync(join(world, "fix", "view")); expect(audience()).toBe("shared"); // gh gave no answer
});

test("open makes a detached worktree of the remote's default branch as it is now, and leaves the checkout alone", () => {
  // The default branch was renamed on the remote after the clone: the clone's origin/HEAD still says main.
  git(seed, ["push", "-q", "origin", "main:trunk"]);
  git(bare, ["symbolic-ref", "HEAD", "refs/heads/trunk"]);
  git(bare, ["branch", "-q", "-D", "main"]);
  writeFileSync(join(seed, "later.md"), "later\n");
  git(seed, ["add", "-A"]); git(seed, ["commit", "-q", "-m", "later"]); git(seed, ["push", "-q", "origin", "main:trunk"]);
  expect(git(brain, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"])).toBe("origin/main");
  const before = checkout(brain);

  const { w, dir, body } = opened();
  expect(git(w, ["rev-parse", "HEAD"])).toBe(git(bare, ["rev-parse", "trunk"]));
  expect(git(w, ["rev-parse", "--abbrev-ref", "HEAD"])).toBe("HEAD");
  expect(existsSync(join(w, "later.md"))).toBe(true);
  expect(readFileSync(join(w, "index.md"), "utf8")).toBe("- [[old]]\n"); // the remote's text, not the unsaved one
  expect(body).toBe(join(dir, "body.md"));
  expect(readFileSync(join(dir, "state"), "utf8").trim().split("\n")).toEqual([brain, "acme/notes", "trunk", BRANCH, "own"]);
  expect(checkout(brain)).toBe(before);
});

test("open lists the files removed in the last 30 days, a merge included, and the files of a declined proposal", () => {
  const old = { GIT_AUTHOR_DATE: daysAgo(60), GIT_COMMITTER_DATE: daysAgo(60) };
  for (const f of ["a.md", "gone.md", "ancient.md"]) writeFileSync(join(seed, f), `${f}\n`);
  git(seed, ["add", "-A"]); git(seed, ["commit", "-q", "-m", "more"], old);
  git(seed, ["rm", "-q", "ancient.md"]); git(seed, ["commit", "-q", "-m", "long ago"], old);
  git(seed, ["checkout", "-q", "-b", "side"]);
  git(seed, ["rm", "-q", "gone.md"]); git(seed, ["commit", "-q", "-m", "on a branch, long ago"], old);
  git(seed, ["checkout", "-q", "main"]);
  git(seed, ["rm", "-q", "old.md"]); git(seed, ["mv", "a.md", "b.md"]); git(seed, ["commit", "-q", "-m", "now"]);
  git(seed, ["merge", "-q", "--no-ff", "-m", "merge side", "side"]);
  git(seed, ["push", "-q", "origin", "main"]);
  fix("closed", [
    `atlas/reconcile-2026-01-01\t${daysAgo(10)}\tnotes/a.md`, `atlas/reconcile-2026-01-01\t${daysAgo(10)}\tnotes/a.md`,
    `atlas/reconcile-2025-01-01\t${daysAgo(60)}\tnotes/too-old.md`, `feature/x\t${daysAgo(5)}\tREADME.md`,
  ].join("\n") + "\n");

  const { out } = opened();
  expect(field(out, "removed").sort()).toEqual(["D\tgone.md", "D\told.md", "R100\ta.md\tb.md"]);
  expect(field(out, "declined")).toEqual([`notes/a.md\t${daysAgo(10).slice(0, 10)}`]);
});

test("open takes the next free branch name of the day", () => {
  git(seed, ["push", "-q", "origin", `main:refs/heads/${BRANCH}`, `main:refs/heads/${BRANCH}-2`]);
  const { dir } = opened();
  expect(readFileSync(join(dir, "state"), "utf8").split("\n")[3]).toBe(`${BRANCH}-3`);
});

test("open does nothing while a proposal is open, whoever opened it", () => {
  fix("open", "feature/x\thttps://github.com/acme/notes/pull/2\natlas/reconcile-2026-01-01\thttps://github.com/acme/notes/pull/3\n");
  const r = run("open", brain);
  expect(r.code).toBe(0);
  expect(r.out).toBe("open\thttps://github.com/acme/notes/pull/3\n");
  expect(git(brain, ["worktree", "list"]).split("\n")).toHaveLength(1);
  expect(leftovers()).toEqual([]);
  expect(ghLog().some((l) => l.includes("--state open") && l.includes("-R acme/notes"))).toBe(true);
});

test("open refuses a repository whose origin is not on GitHub", () => {
  git(brain, ["remote", "set-url", "origin", "https://gitlab.com/acme/notes.git"]);
  const r = run("open", brain);
  expect(r.code).toBe(1);
  expect(r.err).toContain("not on GitHub");
  expect(leftovers()).toEqual([]);
});

test("publish commits to a new branch, opens the pull request in origin's repository and cleans up", () => {
  const before = checkout(brain);
  const main = git(bare, ["rev-parse", "main"]);
  const { w, dir, body } = opened();
  edit(w);
  writeFileSync(body, "| File | Change | Source and date |\n| --- | --- | --- |\n| index.md | link | row 3 of the tracker, 2026-12-10 |\n");

  const r = run("publish", dir);
  expect(r).toEqual({ code: 0, out: "opened\thttps://github.com/acme/notes/pull/7\tready\n", err: "" });
  expect(git(bare, ["rev-parse", "main"])).toBe(main); // the default branch did not move
  expect(git(bare, ["rev-parse", `${BRANCH}~1`])).toBe(main);
  expect(git(bare, ["log", "-1", "--format=%s", BRANCH])).toBe(TITLE);
  expect(git(bare, ["show", "--name-status", "--format=", BRANCH]).split("\n").sort()).toEqual(["A\tnew.md", "M\tindex.md"]);
  expect(ghLog().filter((l) => l.startsWith("pr create"))).toEqual([`pr create -R acme/notes --head ${BRANCH} --base main --title ${TITLE} --body-file ${body}`]);
  expect(existsSync(dir)).toBe(false);
  expect(git(brain, ["worktree", "list", "--porcelain"])).not.toContain("prunable");
  expect(git(brain, ["worktree", "list"]).split("\n")).toHaveLength(1);
  expect(checkout(brain)).toBe(before);
});

test("publish opens a draft in a repository other people read, and a ready one where there are no drafts", () => {
  fix("people", "3\n");
  let o = opened(); edit(o.w); writeFileSync(o.body, "one change\n");
  expect(run("publish", o.dir).out).toBe("opened\thttps://github.com/acme/notes/pull/7\tdraft\n");
  expect(ghLog().filter((l) => l.startsWith("pr create")).map((l) => l.endsWith(" --draft"))).toEqual([true]);

  writeFileSync(join(world, "gh.log"), ""); fix("no-drafts", "");
  o = opened(); edit(o.w); writeFileSync(o.body, "one change\n");
  expect(run("publish", o.dir).out).toBe("opened\thttps://github.com/acme/notes/pull/7\tready, this repository has no draft pull requests\n");
  expect(ghLog().filter((l) => l.startsWith("pr create")).map((l) => l.endsWith(" --draft"))).toEqual([true, false]);
});

test("publish with nothing changed pushes nothing and opens nothing", () => {
  const { dir } = opened();
  expect(run("publish", dir)).toEqual({ code: 0, out: "none\tnothing drifted\n", err: "" });
  expect(git(bare, ["branch", "--list", "atlas/*"])).toBe("");
  expect(ghLog().some((l) => l.startsWith("pr create"))).toBe(false);
  expect(leftovers()).toEqual([]);
});

test("publish waits for the pull request text, and refuses text that notifies someone or marks another record", () => {
  const { w, dir, body } = opened();
  edit(w);
  let r = run("publish", dir);
  expect(r.code).toBe(2);
  expect(r.err).toContain(body);
  for (const line of ["See #12 for the rest", "As in acme/app#4", "Thanks @marta", "(@marta)", "https://github.com/acme/notes/issues/9", "https://github.com/acme/app/pull/31", "Fixes ENG-12", "closes: OPS-7", "Related to ENG-3"]) {
    writeFileSync(body, `Changes\n${line}\n`);
    r = run("publish", dir);
    expect([line, r.code]).toEqual([line, 2]);
    expect(r.err).toContain(`2:${line}`);
  }
  expect(existsSync(w)).toBe(true); // still there to fix
  expect(git(bare, ["branch", "--list", "atlas/*"])).toBe("");
  expect(ghLog().some((l) => l.startsWith("pr create"))).toBe(false);

  writeFileSync(body, "## Changes\n\n| # | File | Source and date |\n| --- | --- | --- |\n| 1 | index.md | pull request 12 of the app repository, merged 2026-12-10 |\n\nAsked by mail (marta@example.com), ticket ENG 12 fixed 2026-12-01. See [the list](index.md#2026-12-01).\n");
  expect(run("publish", dir).code).toBe(0);
});

test("publish stands down when another proposal was opened meanwhile", () => {
  const { w, dir, body } = opened();
  edit(w); writeFileSync(body, "one change\n");
  fix("open", "atlas/reconcile-2026-01-01\thttps://github.com/acme/notes/pull/3\n");
  expect(run("publish", dir)).toEqual({ code: 0, out: "none\tanother proposal was opened meanwhile: https://github.com/acme/notes/pull/3\n", err: "" });
  expect(git(bare, ["branch", "--list", "atlas/*"])).toBe("");
  expect(leftovers()).toEqual([]);
});

test("publish never overwrites a branch that appeared on the remote", () => {
  const { w, dir, body } = opened();
  edit(w); writeFileSync(body, "one change\n");
  writeFileSync(join(seed, "theirs.md"), "theirs\n");
  git(seed, ["checkout", "-q", "-b", "theirs"]); git(seed, ["add", "-A"]); git(seed, ["commit", "-q", "-m", "theirs"]);
  git(seed, ["push", "-q", "origin", `theirs:refs/heads/${BRANCH}`]);
  const theirs = git(bare, ["rev-parse", BRANCH]);

  const r = run("publish", dir);
  expect([r.code, r.out]).toEqual([1, `none\tthe push of ${BRANCH} was rejected\n`]);
  expect(git(bare, ["rev-parse", BRANCH])).toBe(theirs);
  expect(ghLog().some((l) => l.startsWith("pr create"))).toBe(false);
  expect(leftovers()).toEqual([]);
});

test("publish names the pushed branch when the pull request cannot be opened", () => {
  const { w, dir, body } = opened();
  edit(w); writeFileSync(body, "one change\n"); fix("create-fails", "");
  const r = run("publish", dir);
  expect([r.code, r.out]).toEqual([1, `none\tthe branch ${BRANCH} is pushed, but no pull request: GraphQL: something went wrong \n`]);
  expect(leftovers()).toEqual([]);
});

test("publish refuses a folder it did not make and a branch it may not push", () => {
  expect(run("publish", join(world, "home")).code).toBe(1);
  for (const branch of ["main", "feature/x"]) {
    const { w, dir, body } = opened();
    edit(w); writeFileSync(body, "one change\n");
    writeFileSync(join(dir, "state"), [brain, "acme/notes", "main", branch, "own"].join("\n") + "\n");
    const r = run("publish", dir);
    expect([r.code, r.err.includes("Refusing to push")]).toEqual([1, true]);
    expect(run("close", dir).code).toBe(1); // the same check guards close
    git(brain, ["worktree", "remove", "--force", w]);
  }
  expect(git(bare, ["for-each-ref", "--format=%(refname)"])).toBe("refs/heads/main");
});

test("close removes the worktree and its folder without publishing", () => {
  const before = checkout(brain);
  const { w, dir } = opened();
  edit(w);
  expect(run("close", dir)).toEqual({ code: 0, out: "", err: "" });
  expect(existsSync(dir)).toBe(false);
  expect(git(brain, ["worktree", "list", "--porcelain"])).not.toContain("prunable");
  expect(git(bare, ["branch", "--list", "atlas/*"])).toBe("");
  expect(checkout(brain)).toBe(before);
});
