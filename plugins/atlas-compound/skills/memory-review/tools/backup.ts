// Copies of files taken before a memory review changes them, and what each change did. The only
// writer of this skill. It writes in its own run folder, and outside it one thing only: the empty
// file that `save --expect absent` creates. The usage is in USAGE below.
import { createHash } from "node:crypto";
import { appendFileSync, chmodSync, closeSync, mkdirSync, openSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { ConfigError, machine, stateDir } from "../../setup/tools/config.ts";
import { abspath, clean, errorCode, expand, isDir, join, mask, NEVER, print, realpath, secretLines, strerror } from "./inventory.ts";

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
const PARTS = ["files", "last"]; // first copies, the state at the last save
const FIRST = ["saved", "new"]; // a file's first state in the run; a `seen` line is what one save saw
const SHA256 = /^[0-9a-f]{64}$/;

export class BackupError extends Error {}

export type Line = { v: number; at: string; machine: string; status: string; real: string; path?: string; sha256?: string | null; mode?: string; backup?: string; bytes?: number };

const parentOf = (path: string) => path.slice(0, path.lastIndexOf("/")) || "/";
const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const stamp = (now: Date) => now.toISOString().replace(/\.\d{3}Z$/, "Z");
const sha = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");

// A system error as Python words an OSError: [Errno 21] Is a directory: '/the/path'.
function systemError(error: unknown): string | undefined {
  const code = errorCode(error);
  if (!code) return undefined;
  const { errno, path } = error as { errno?: number; path?: string };
  return `[Errno ${Math.abs(errno ?? 0)}] ${strerror(error)}${path ? `: '${path}'` : ""}`;
}

// Where this machine's run folders live, as a real path.
export function root(): string {
  return join(realpath(join(stateDir(), "memory-review")), machine());
}

// Make this run's folder and return it.
export function start(now = new Date()): string {
  const base = root();
  mkdirSync(base, { recursive: true, mode: 0o700 });
  const time = stamp(now).replace(/[-:]/g, "");
  for (const suffix of ["", ...Array.from({ length: 98 }, (_, n) => `-${n + 2}`)]) {
    const run = join(base, time + suffix);
    try {
      mkdirSync(run, { mode: 0o700 });
    } catch (error) {
      if (errorCode(error) === "EEXIST") continue;
      throw error;
    }
    for (const part of PARTS) mkdirSync(join(run, part), { mode: 0o700 });
    return run;
  }
  throw new BackupError(`no free run folder under ${base}`);
}

// The run folder behind a path, as a real path: a folder that `start` made for this machine.
export function checkRun(run: string): string {
  const real = realpath(abspath(expand(run)));
  if (parentOf(real) !== root() || !isDir(join(real, "files"))) {
    throw new BackupError(`${clean(run)} is not a run folder of this machine: \`start\` makes one under ${root()}`);
  }
  return real;
}

// Where a file's copy sits in one part of the run: RUN/<part>/<the real path>.
export function place(run: string, part: string, real: string): string {
  return join(run, part, real.replace(/^\/+/, ""));
}

function stale(real: string, now: string): string {
  return `${real} is not the file that was approved (${now}): nothing was copied. Run the inventory again, show the item again and wait for a new OK`;
}

// Copy a file to `dest`, mode 600, with the file's times, and return the copy's sha256. With
// `expect`, bytes with another sha256 are refused: the file is not the one that was approved.
function stash(real: string, dest: string, expect?: string): string {
  let data: Buffer;
  try {
    data = readFileSync(real);
  } catch (error) {
    if (errorCode(error)) (error as { path?: string }).path ??= real; // the message names the file
    throw error;
  }
  const made = sha(data);
  if (expect !== undefined && made !== expect) throw new BackupError(stale(real, `its sha256 is now ${made}`));
  const info = statSync(real, { bigint: true });
  mkdirSync(parentOf(dest), { recursive: true, mode: 0o700 });
  writeFileSync(dest, data, { mode: 0o600 });
  chmodSync(dest, 0o600);
  // Times in seconds as numbers keep a fraction of a microsecond; node:fs sets no finer time.
  utimesSync(dest, Number(info.atimeNs) / 1e9, Number(info.mtimeNs) / 1e9);
  return made;
}

// The manifest's records, one a line, a line ended by \r\n, \r or \n.
export function records(run: string): Line[] {
  let text: string;
  try {
    text = readFileSync(join(run, MANIFEST), "utf8");
  } catch (error) {
    if (errorCode(error) === "ENOENT") return [];
    throw error;
  }
  return text.split(/\r\n|\r|\n/).filter((line) => line.trim()).map((line) => JSON.parse(line));
}

// The first record of a real file in this run: the state that an undo goes back to.
function first(run: string, real: string): Line | undefined {
  return records(run).find((r) => r.real === real && FIRST.includes(r.status));
}

// What the last save of a real file saw: a record with its sha256, or undefined for none.
function seen(run: string, real: string): Line | undefined {
  return records(run).findLast((r) => r.real === real && r.status === "seen");
}

// One manifest line, spaced as Python's json.dumps writes it, so runs from either tool read alike.
function note(run: string, record: Line): void {
  const line = `{${Object.entries(record).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(", ")}}\n`;
  appendFileSync(join(run, MANIFEST), line, { mode: 0o600 });
}

// [the path as given, made absolute; the real file; the words that say how it was reached]. A
// session transcript, a settings file or a .env file, by either path, is refused: the inventory never
// reads one, and this tool never copies or compares one.
function paths(path: string): [string, string, string] {
  const given = abspath(expand(path));
  const real = realpath(given);
  if (NEVER.test(given) || NEVER.test(real)) throw new BackupError(`${given} is a session transcript, a settings file or a .env file: never copied or compared`);
  return [given, real, real !== given ? ` (reached through ${given})` : ""];
}

function statOrNull(path: string) {
  try {
    return statSync(path);
  } catch (error) {
    if (errorCode(error) === "ENOENT") return null;
    throw error;
  }
}

// Copy one file into the run folder and return the line to print. `expect` is the sha256 the file
// must have, or "absent" for a file that must not exist and is then created empty.
export function save(run: string, path: string, expect?: string): string {
  const [given, real, via] = paths(path);
  const known = first(run, real);
  const info = statOrNull(real);
  if (expect !== undefined && (info === null) !== (expect === "absent")) {
    throw new BackupError(stale(real, info === null ? "it does not exist" : "it exists now"));
  }
  const want = expect === "absent" ? undefined : expect;
  const copy = place(run, "files", real);
  const at = stamp(new Date());
  const machineTag = nameOf(parentOf(run));
  let record: Line = { v: 1, at, machine: machineTag, path: given, real } as Line;
  let line: string;
  if (!known && !info) line = `new: ${given} does not exist yet (nothing to copy; delete it to undo)`;
  else if (!known && info) {
    const made = stash(real, copy, want);
    record = { ...record, status: "saved", sha256: made, mode: (info.mode & 0o7777).toString(8).padStart(4, "0"), backup: copy, bytes: info.size };
    line = `saved: ${real}${via} → ${copy}`;
  } else if (known?.status === "new") line = `new: ${real}${via} did not exist before this run (nothing was copied; delete it to undo)`;
  else line = `kept: ${real}${via} already has its copy from before this run: ${copy}`;
  if (expect === "absent") {
    closeSync(openSync(real, "wx", 0o600));
    line = known?.status === "saved" ? `${line}; it was created empty again` : `new: ${real}${via} was created empty by this run (delete it to undo)`;
  }
  if (!known) note(run, info ? record : ({ status: "new", ...record } as Line));
  const last = place(run, "last", real);
  let now: string | null = null;
  if (statOrNull(real)) now = stash(real, last, want);
  else rmSync(last, { force: true });
  note(run, { v: 1, at, machine: machineTag, status: "seen", real, sha256: now });
  return line;
}

// shlex.quote: a word the shell reads as it is.
export function quote(word: string): string {
  if (!word) return "''";
  if (/^[\w@%+=:,./-]+$/.test(word)) return word;
  return `'${word.replaceAll("'", `'"'"'`)}'`;
}

// The commands that put every file of the run back, one per file, every word quoted for the shell.
// Nothing is run. A command that the output's mask would change names a path that reads as a
// secret: it is replaced by a `# NO COMMAND:` comment that points at the manifest.
export function undo(run: string): string[] {
  const lines: string[] = [];
  const done = new Set<string>();
  for (const r of records(run)) {
    if (!FIRST.includes(r.status) || done.has(r.real)) continue;
    done.add(r.real);
    const q = quote(r.real);
    const line = r.status === "new" ? `rm -f ${q}` : `cp ${quote(place(run, "files", r.real))} ${q} && chmod ${quote(r.mode ?? "")} ${q}`;
    lines.push(mask(line) === line ? line : `# NO COMMAND: a path reads as a secret; take it from ${join(run, MANIFEST)}`);
  }
  return lines;
}

// str.splitlines(): the line breaks Python's str knows, not only \n.
const BREAKS = new Set([10, 11, 12, 13, 0x1c, 0x1d, 0x1e, 0x85, 0x2028, 0x2029]);

export function textLines(text: string): string[] {
  const out: string[] = [];
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    if (!BREAKS.has(text.charCodeAt(i))) continue;
    out.push(text.slice(start, i));
    if (text[i] === "\r" && text[i + 1] === "\n") i++;
    start = i + 1;
  }
  if (start < text.length) out.push(text.slice(start));
  return out;
}

// A file's lines, its sha256 and whether it is text that can be shown (UTF-8, no NUL byte), or
// [null, null, true] when there is no file.
function fileLines(path: string): [string[] | null, string | null, boolean] {
  let data: Uint8Array;
  try {
    data = readFileSync(path);
  } catch (error) {
    if (errorCode(error) === "ENOENT") return [null, null, true];
    throw error;
  }
  let text = true;
  try {
    text = !new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(data).includes("\0");
  } catch {
    text = false;
  }
  return [textLines(new TextDecoder("utf-8", { ignoreBOM: true }).decode(data)), sha(data), text];
}

type Opcode = [tag: "replace" | "delete" | "insert" | "equal", i1: number, i2: number, j1: number, j2: number];

// difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes(): the longest matching block,
// then the same on each side of it, so the hunks are the ones Python prints.
export function opcodes(a: string[], b: string[]): Opcode[] {
  const b2j = new Map<string, number[]>();
  b.forEach((line, j) => {
    const at = b2j.get(line);
    if (at) at.push(j);
    else b2j.set(line, [j]);
  });
  const longest = (alo: number, ahi: number, blo: number, bhi: number): [number, number, number] => {
    let [besti, bestj, bestsize] = [alo, blo, 0];
    let j2len = new Map<number, number>();
    for (let i = alo; i < ahi; i++) {
      const next = new Map<number, number>();
      for (const j of b2j.get(a[i]) ?? []) {
        if (j < blo) continue;
        if (j >= bhi) break;
        const k = (j2len.get(j - 1) ?? 0) + 1;
        next.set(j, k);
        if (k > bestsize) [besti, bestj, bestsize] = [i - k + 1, j - k + 1, k];
      }
      j2len = next;
    }
    while (besti > alo && bestj > blo && a[besti - 1] === b[bestj - 1]) [besti, bestj, bestsize] = [besti - 1, bestj - 1, bestsize + 1];
    while (besti + bestsize < ahi && bestj + bestsize < bhi && a[besti + bestsize] === b[bestj + bestsize]) bestsize++;
    return [besti, bestj, bestsize];
  };
  const blocks: [number, number, number][] = [];
  const queue: [number, number, number, number][] = [[0, a.length, 0, b.length]];
  while (queue.length) {
    const [alo, ahi, blo, bhi] = queue.pop() as [number, number, number, number];
    const [i, j, k] = longest(alo, ahi, blo, bhi);
    if (!k) continue;
    blocks.push([i, j, k]);
    if (alo < i && blo < j) queue.push([alo, i, blo, j]);
    if (i + k < ahi && j + k < bhi) queue.push([i + k, ahi, j + k, bhi]);
  }
  blocks.sort((x, y) => x[0] - y[0] || x[1] - y[1] || x[2] - y[2]);
  const merged: [number, number, number][] = [];
  let [i1, j1, k1] = [0, 0, 0];
  for (const [i2, j2, k2] of blocks) {
    if (i1 + k1 === i2 && j1 + k1 === j2) k1 += k2;
    else {
      if (k1) merged.push([i1, j1, k1]);
      [i1, j1, k1] = [i2, j2, k2];
    }
  }
  if (k1) merged.push([i1, j1, k1]);
  merged.push([a.length, b.length, 0]);
  const out: Opcode[] = [];
  let [i, j] = [0, 0];
  for (const [ai, bj, size] of merged) {
    const tag = i < ai && j < bj ? "replace" : i < ai ? "delete" : j < bj ? "insert" : "";
    if (tag) out.push([tag, i, ai, j, bj]);
    [i, j] = [ai + size, bj + size];
    if (size) out.push(["equal", ai, i, bj, j]);
  }
  return out;
}

function range(start: number, count: number): string {
  return count === 1 ? String(start + 1) : `${count ? start + 1 : start},${count}`;
}

// The changed stretches as [header, lines], as a unified diff with no context.
export function hunks(old: string[], now: string[]): [string, string[]][] {
  return opcodes(old, now)
    .filter(([tag]) => tag !== "equal")
    .map(([, i1, i2, j1, j2]) => [
      `@@ -${range(i1, i2 - i1)} +${range(j1, j2 - j1)} @@`,
      [...old.slice(i1, i2).map((l) => `-${l}`), ...now.slice(j1, j2).map((l) => `+${l}`)],
    ]);
}

// What changed in one file since its last `save`, as text to print: changed lines only, masked, or
// line numbers only when either side holds what looks like a secret or is not text.
export function diff(run: string, path: string): string {
  const [, real, via] = paths(path);
  const known = first(run, real);
  if (!known || !seen(run, real)) throw new BackupError(`${real} has no copy in this run: run \`save\` before the change`);
  const [old, was, oldText] = fileLines(place(run, "last", real));
  const [now, sum, newText] = fileLines(real);
  const shaNow = `sha256 now: ${sum}`;
  if (now === null) {
    if (old === null) return `no change: ${real}${via} does not exist`;
    const copy = known.status === "saved" ? `; its copy from before this run: ${place(run, "files", real)}` : "";
    return `removed: ${real}${via} (${old.length} lines)${copy}`;
  }
  if (old !== null && old.length === now.length && old.every((line, n) => line === now[n])) {
    return `${was === sum ? `no change: ${real}${via}` : `changed: ${real}${via} (line endings or the last line's end only)`}\n${shaNow}`;
  }
  const why = !(oldText && newText)
    ? "the file is not UTF-8 text"
    : [old ?? [], now].some((side) => secretLines(side)[0].size)
      ? "the file holds, or held before this change, what looks like a secret"
      : "";
  const out = [`${old?.length ? "changed: " : "created: "}${real}${via}${why ? ` (content not shown: ${why})` : ""}`];
  for (const [header, lines] of hunks(old ?? [], now)) out.push(header, ...(why ? [] : lines));
  return `${mask(out.join("\n"))}\n${shaNow}`;
}

// The output boundary: every line this tool prints, on either stream, is masked here.
function emit(text: string, fd = 1): void {
  print(mask(text), fd);
}

function handled(error: unknown): string | undefined {
  return error instanceof BackupError ? error.message : systemError(error);
}

export function main(argv: string[]): number {
  try {
    if (argv.length === 1 && argv[0] === "start") {
      emit(start());
      return 0;
    }
    if (argv[0] === "undo" && argv.length === 2) {
      for (const line of undo(checkRun(argv[1]))) emit(line);
      return 0;
    }
    if ((argv[0] === "save" || argv[0] === "diff") && argv.length >= 3) {
      let names = argv.slice(2);
      let expect: string | undefined;
      if (argv[0] === "save" && names[0] === "--expect") {
        const ok = names.length === 3 && (names[1] === "absent" || SHA256.test(names[1]));
        expect = ok ? names[1] : undefined;
        names = ok ? names.slice(2) : []; // one sha256 or `absent`, then one file
      }
      if (names.length) {
        const run = checkRun(argv[1]);
        let failed = 0;
        for (const name of names) {
          try {
            emit(argv[0] === "save" ? save(run, name, expect) : diff(run, name));
          } catch (error) {
            const why = handled(error);
            if (why === undefined) throw error;
            failed++;
            emit(`${argv[0] === "save" ? "NOT SAVED" : "NOT COMPARED"}: ${name}: ${why}`, 2);
          }
        }
        return failed ? 1 : 0;
      }
    }
    emit(USAGE.split("\n\n")[0], 2);
    return 2;
  } catch (error) {
    // Nothing, a stack trace included, leaves unmasked.
    const known = error instanceof ConfigError ? error.message : handled(error);
    emit(known ?? `${error instanceof Error ? error.name : "Error"}: ${error instanceof Error ? error.message : String(error)}`, 2);
    return 1;
  }
}

if (import.meta.main) process.exit(main(process.argv.slice(2)));
