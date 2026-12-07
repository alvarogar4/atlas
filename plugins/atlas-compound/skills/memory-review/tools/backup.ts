// Copies of files taken before a memory review changes them, and what each change did. The only
// writer of this skill. It writes in its own run folder, and outside it one thing only: the empty
// file that `save --expect absent` creates. The usage is in USAGE below.
import { createHash } from "node:crypto";
import { appendFileSync, closeSync, mkdirSync, openSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { machine, stateDir } from "../../setup/tools/config.ts";
import { expand, isDir, mask, NEVER, print, realpath, secretLines } from "./inventory.ts";

export const USAGE = `    bun --no-env-file --config=/dev/null backup.ts start              make a run folder and print it
    bun --no-env-file --config=/dev/null backup.ts save RUN FILE...   copy each file into the run folder
    bun --no-env-file --config=/dev/null backup.ts save RUN --expect SHA256 FILE    the same, only if the file has that sha256
    bun --no-env-file --config=/dev/null backup.ts save RUN --expect absent FILE    create the file, only if it does not exist
    bun --no-env-file --config=/dev/null backup.ts diff RUN FILE...   the lines changed since the last save
    bun --no-env-file --config=/dev/null backup.ts undo RUN           print the commands that put every file back

\`start\` makes \${XDG_STATE_HOME:-~/.local/state}/atlas/compound/memory-review/<machine>/<UTC time>/,
private (mode 700). RUN is such a folder; anything else is refused.

\`save\` copies the real file behind each path (a link is followed) to RUN/files/<the real path>, mode
600, and adds its sha256 and mode to RUN/manifest.jsonl. The first state of a file in a run counts:
a file that has its copy keeps it (\`kept:\`), a path with no file is recorded once as new (\`new:\`).
Every save also keeps the file as it is now in RUN/last/, for \`diff\`. With \`--expect\`, \`save\`
copies nothing unless the bytes have that sha256, or, for \`absent\`, no file is there; then it
creates the file, empty and mode 600.

\`diff\` prints the lines changed since the last \`save\`, with no line around them, masked, and the
file's sha256 now: only line numbers when the file holds or held a secret, or is not UTF-8 text.
\`undo\` prints, and runs none of, one command per file: \`cp\` of the first copy and \`chmod\` to its
mode, or \`rm\` for a file the run created, every path quoted for the shell.

A session transcript, a settings file or a .env file is never copied or compared, by its own path
or through a link. Every line this tool prints is masked first. Exit code 0 when every file was
handled, 1 when one was not or the folder or config cannot be used, 2 for a wrong command line.`;

const MANIFEST = "manifest.jsonl";
const FIRST = ["saved", "new"]; // a file's first state in the run; a `seen` line is what one save saw

export class BackupError extends Error {}

export type Line = { v: number; at: string; machine: string; status: string; real: string; path?: string; sha256?: string | null; mode?: string; backup?: string; bytes?: number };

const stamp = () => new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
const sha = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");
const statOrNull = (path: string) => statSync(path, { throwIfNoEntry: false }) ?? null;

// Where this machine's run folders live, as a real path.
export const root = () => join(realpath(join(stateDir(), "memory-review")), machine());

// Make this run's folder and return it.
export function start(now = new Date()): string {
  const base = root();
  mkdirSync(base, { recursive: true, mode: 0o700 });
  const time = now.toISOString().replace(/\.\d{3}Z$/, "Z").replace(/[-:]/g, "");
  for (let n = 1; n < 100; n++) {
    const run = join(base, n === 1 ? time : `${time}-${n}`);
    try {
      mkdirSync(run, { mode: 0o700 }); // fails when another run took the name
    } catch (error) {
      if ((error as { code?: string }).code === "EEXIST") continue;
      throw error;
    }
    for (const part of ["files", "last"]) mkdirSync(join(run, part), { mode: 0o700 });
    return run;
  }
  throw new BackupError(`no free run folder under ${base}`);
}

// The run folder behind a path, as a real path: a folder that `start` made for this machine.
export function checkRun(run: string): string {
  const real = realpath(expand(run));
  if (dirname(real) !== root() || !isDir(join(real, "files"))) {
    throw new BackupError(`${run} is not a run folder of this machine: \`start\` makes one under ${root()}`);
  }
  return real;
}

// Where a file's copy sits in one part of the run: RUN/<part>/<the real path>.
export const place = (run: string, part: string, real: string) => join(run, part, real);

// Copy a file to `dest`, mode 600, and return the copy's sha256. With `expect`, bytes with another
// sha256 are refused: the file is not the one that was approved.
function stash(real: string, dest: string, expect?: string): string {
  const data = readFileSync(real);
  const made = sha(data);
  if (expect !== undefined && made !== expect) throw new BackupError(stale(real, `its sha256 is now ${made}`));
  mkdirSync(dirname(dest), { recursive: true, mode: 0o700 });
  writeFileSync(dest, data, { mode: 0o600 });
  return made;
}

const stale = (real: string, now: string) =>
  `${real} is not the file that was approved (${now}): nothing was copied. Run the inventory again, show the item again and wait for a new OK`;

// The manifest's records, one a line.
export function records(run: string): Line[] {
  const path = join(run, MANIFEST);
  if (!statOrNull(path)) return [];
  return readFileSync(path, "utf8").split("\n").filter((line) => line.trim()).map((line) => JSON.parse(line));
}

const first = (run: string, real: string) => records(run).find((r) => r.real === real && FIRST.includes(r.status));
const note = (run: string, record: Line) => appendFileSync(join(run, MANIFEST), `${JSON.stringify(record)}\n`, { mode: 0o600 });

// [the path as given, made absolute; the real file; the words that say how it was reached]. A
// session transcript, a settings file or a .env file, by either path, is refused.
function paths(path: string): [string, string, string] {
  const given = resolve(expand(path));
  const real = realpath(given);
  if (NEVER.test(given) || NEVER.test(real)) throw new BackupError(`${given} is a session transcript, a settings file or a .env file: never copied or compared`);
  return [given, real, real !== given ? ` (reached through ${given})` : ""];
}

// Copy one file into the run folder and return the line to print. `expect` is the sha256 the file
// must have, or "absent" for a file that must not exist and is then created empty.
export function save(run: string, path: string, expect?: string): string {
  const [given, real, via] = paths(path);
  const known = first(run, real);
  const info = statOrNull(real);
  if (expect !== undefined && !info !== (expect === "absent")) throw new BackupError(stale(real, info ? "it exists now" : "it does not exist"));
  const want = expect === "absent" ? undefined : expect;
  const copy = place(run, "files", real);
  const base = { v: 1, at: stamp(), machine: basename(dirname(run)), real };
  let line: string;
  if (!known && !info) line = `new: ${given} does not exist yet (nothing to copy; delete it to undo)`;
  else if (!known && info) {
    const mode = (info.mode & 0o7777).toString(8).padStart(4, "0");
    note(run, { ...base, path: given, status: "saved", sha256: stash(real, copy, want), mode, backup: copy, bytes: info.size });
    line = `saved: ${real}${via} → ${copy}`;
  } else if (known?.status === "new") line = `new: ${real}${via} did not exist before this run (nothing was copied; delete it to undo)`;
  else line = `kept: ${real}${via} already has its copy from before this run: ${copy}`;
  if (expect === "absent") {
    closeSync(openSync(real, "wx", 0o600));
    line = known?.status === "saved" ? `${line}; it was created empty again` : `new: ${real}${via} was created empty by this run (delete it to undo)`;
  }
  if (!known && !info) note(run, { ...base, path: given, status: "new" });
  const last = place(run, "last", real);
  let now: string | null = null;
  if (statOrNull(real)) now = stash(real, last, want);
  else rmSync(last, { force: true });
  note(run, { ...base, status: "seen", sha256: now });
  return line;
}

// A word the shell reads as it is.
export const quote = (word: string) => (/^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", `'"'"'`)}'`);

// The commands that put every file of the run back, one per file, every word quoted for the shell.
// Nothing is run. A command that the output's mask would change names a path that reads as a
// secret: it is replaced by a `# NO COMMAND:` comment that points at the manifest.
export function undo(run: string): string[] {
  const done = new Set<string>();
  return records(run).flatMap((r) => {
    if (!FIRST.includes(r.status) || done.has(r.real)) return [];
    done.add(r.real);
    const q = quote(r.real);
    const line = r.status === "new" ? `rm -f ${q}` : `cp ${quote(place(run, "files", r.real))} ${q} && chmod ${quote(r.mode ?? "")} ${q}`;
    return [mask(line) === line ? line : `# NO COMMAND: a path reads as a secret; take it from ${join(run, MANIFEST)}`];
  });
}

// A file's lines, its sha256 and whether it is text that can be shown (UTF-8, no NUL byte), or
// [null, null, true] when there is no file.
function fileLines(path: string): [string[] | null, string | null, boolean] {
  if (!statOrNull(path)) return [null, null, true];
  const data = readFileSync(path);
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(data);
  } catch {
    return [new TextDecoder().decode(data).split("\n"), sha(data), false];
  }
  const lines = text.split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();
  return [lines, sha(data), !text.includes("\0")];
}

const range = (start: number, count: number) => (count === 1 ? String(start + 1) : `${count ? start + 1 : start},${count}`);

// The changed stretches as [header, lines], as a unified diff with no context: the longest common
// subsequence of lines between the parts that differ.
export function hunks(old: string[], now: string[]): [string, string[]][] {
  let head = 0;
  while (head < old.length && head < now.length && old[head] === now[head]) head++;
  let tail = 0;
  while (tail < old.length - head && tail < now.length - head && old[old.length - 1 - tail] === now[now.length - 1 - tail]) tail++;
  const a = old.slice(head, old.length - tail);
  const b = now.slice(head, now.length - tail);
  const lcs = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  }
  const out: [string, string[]][] = [];
  let [i, j] = [0, 0];
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      i++;
      j++;
      continue;
    }
    const [i1, j1] = [i, j];
    while ((i < a.length || j < b.length) && !(i < a.length && j < b.length && a[i] === b[j])) {
      if (j === b.length || (i < a.length && lcs[i + 1][j] >= lcs[i][j + 1])) i++;
      else j++;
    }
    out.push([`@@ -${range(head + i1, i - i1)} +${range(head + j1, j - j1)} @@`, [...a.slice(i1, i).map((l) => `-${l}`), ...b.slice(j1, j).map((l) => `+${l}`)]]);
  }
  return out;
}

// What changed in one file since its last `save`, as text to print: changed lines only, masked, or
// line numbers only when either side holds what looks like a secret or is not text.
export function diff(run: string, path: string): string {
  const [, real, via] = paths(path);
  const known = first(run, real);
  if (!known) throw new BackupError(`${real} has no copy in this run: run \`save\` before the change`);
  const [old, was, oldText] = fileLines(place(run, "last", real));
  const [now, sum, newText] = fileLines(real);
  if (now === null) {
    if (old === null) return `no change: ${real}${via} does not exist`;
    const copy = known.status === "saved" ? `; its copy from before this run: ${place(run, "files", real)}` : "";
    return `removed: ${real}${via} (${old.length} lines)${copy}`;
  }
  const shaNow = `sha256 now: ${sum}`;
  if (was === sum) return `no change: ${real}${via}\n${shaNow}`;
  const why = !(oldText && newText)
    ? "the file is not UTF-8 text"
    : [old ?? [], now].some((side) => secretLines(side).size)
      ? "the file holds, or held before this change, what looks like a secret"
      : "";
  const changes = hunks(old ?? [], now);
  if (!changes.length && old) return `changed: ${real}${via} (line endings or the last line's end only)\n${shaNow}`;
  const out = [`${old?.length ? "changed: " : "created: "}${real}${via}${why ? ` (content not shown: ${why})` : ""}`];
  for (const [header, lines] of changes) out.push(header, ...(why ? [] : lines));
  return `${mask(out.join("\n"))}\n${shaNow}`;
}

// The output boundary: every line this tool prints, on either stream, is masked here.
const emit = (text: string, fd = 1) => print(mask(text), fd);

const why = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function main(argv: string[]): number {
  try {
    const [command, run, ...rest] = argv;
    if (command === "start" && argv.length === 1) {
      emit(start());
      return 0;
    }
    if (command === "undo" && argv.length === 2) {
      for (const line of undo(checkRun(run))) emit(line);
      return 0;
    }
    let names = rest;
    let expect: string | undefined;
    if (command === "save" && names[0] === "--expect") {
      const ok = names.length === 3 && (names[1] === "absent" || /^[0-9a-f]{64}$/.test(names[1]));
      expect = ok ? names[1] : undefined;
      names = ok ? names.slice(2) : []; // one sha256 or `absent`, then one file
    }
    if ((command !== "save" && command !== "diff") || !names.length) {
      emit(USAGE.split("\n\n")[0], 2);
      return 2;
    }
    const folder = checkRun(run);
    let failed = 0;
    for (const name of names) {
      try {
        emit(command === "save" ? save(folder, name, expect) : diff(folder, name));
      } catch (error) {
        failed++;
        emit(`${command === "save" ? "NOT SAVED" : "NOT COMPARED"}: ${name}: ${why(error)}`, 2);
      }
    }
    return failed ? 1 : 0;
  } catch (error) {
    emit(why(error), 2); // nothing, a stack trace included, leaves unmasked
    return 1;
  }
}

if (import.meta.main) process.exit(main(process.argv.slice(2)));
