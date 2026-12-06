// The session and tool-call log hook, run as `bun hook.ts <config file>` by ../log-hook.sh
// when the config has ATLAS_COMPOUND_LOG=1. Reads one hook event on stdin and appends one line about
// it (record.ts) to <data folder>/logs/<machine>/<YYYY-MM>/<session>.jsonl. Keys come from the config
// file only, never from the environment. It prints nothing, sends nothing anywhere, and ends with
// status 0 whatever happens: an event it cannot read, or any error, writes nothing.
import { randomBytes } from "node:crypto";
import { closeSync, existsSync, linkSync, mkdirSync, openSync, readFileSync, unlinkSync, writeSync } from "node:fs";
import { join } from "node:path";
import { dlopen, FFIType } from "bun:ffi";
import { home, makeBrain, realpath, statOf } from "./lookup";
import { build, encode, isObject, stem } from "./record";

const INPUT_MAX = 64 * 1024 * 1024; // bytes of one event; a larger one is not logged
const DEADLINE = 2000; // ms all of it may take: an agent waits for some hooks
const OPEN_TRIES = 8; // opens of a log file that may fail with ENOENT while another hook creates it
const MACHINE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const SPACE = "[\\t\\n\\v\\f\\r ]";
const LOCK_EX = 2;
const LOCK_NB = 4;

// One key of the config file as compound_config.py reads it: `export` and spaces around the name
// allowed, quotes around the value dropped, a leading ~/ the home folder, the last line wins.
export function readKey(text: string, name: string): string | undefined {
  const pattern = new RegExp(`^${SPACE}*(?:export${SPACE}+)?${name}${SPACE}*=(.*)$`, "s");
  let value: string | undefined;
  for (const line of text.split("\n")) {
    const found = pattern.exec(line);
    if (!found) continue;
    value = found[1].trim().replaceAll("\r", "");
    if (value.length >= 2 && value[0] === value.at(-1) && `"'`.includes(value[0])) value = value.slice(1, -1);
    if (value === "~" || value.startsWith("~/")) value = home() + value.slice(1);
  }
  return value || undefined;
}

function stateDir(): string {
  const state = process.env.XDG_STATE_HOME;
  return join(state?.startsWith("/") ? state : join(home(), ".local", "state"), "atlas", "compound");
}

// This machine's tag: ATLAS_MACHINE, else the random one in <state folder>/machine-id, made the first
// time. Two hooks that make it at once agree: each links a file of its own in place, the first wins.
export function machine(config: string): string {
  const configured = readKey(config, "ATLAS_MACHINE");
  if (configured !== undefined) {
    if (!MACHINE.test(configured)) throw new Error("ATLAS_MACHINE is not a tag");
    return configured;
  }
  const path = join(stateDir(), "machine-id");
  if (!existsSync(path)) {
    mkdirSync(stateDir(), { recursive: true, mode: 0o700 });
    const mine = join(stateDir(), `.machine-id.${process.pid}.${randomBytes(4).toString("hex")}`);
    const fd = openSync(mine, "wx", 0o600);
    try {
      try {
        const tag = Buffer.from(`machine-${randomBytes(4).toString("hex")}\n`);
        if (writeSync(fd, tag) !== tag.length) throw new Error("machine-id not written whole");
      } finally {
        closeSync(fd);
      }
      linkSync(mine, path);
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
    } finally {
      unlinkSync(mine);
    }
  }
  const tag = readFileSync(path, "latin1").trim();
  if (!MACHINE.test(tag)) throw new Error("machine-id holds no tag");
  return tag;
}

function brainOf(config: string) {
  const folder = readKey(config, "ATLAS_BRAIN_PATH");
  if (!folder || !(statOf(folder)?.isDirectory() ?? false)) return undefined;
  return makeBrain(folder, readKey(config, "ATLAS_QMD_CMD") ?? "", readKey(config, "ATLAS_OBSIDIAN_CMD") ?? "");
}

// <data folder>/logs/<machine>/<YYYY-MM>/<session>.jsonl, its folders made private. The data folder
// is ATLAS_COMPOUND_DATA, else the state folder.
function logFile(config: string, tag: string, record: Record<string, unknown>): string {
  const configured = readKey(config, "ATLAS_COMPOUND_DATA");
  if (configured !== undefined && !configured.startsWith("/")) throw new Error("ATLAS_COMPOUND_DATA is not absolute");
  let folder = realpath(configured ?? stateDir());
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  for (const part of ["logs", tag, String(record.ts).slice(0, 7)]) {
    folder = join(folder, part);
    mkdirSync(folder, { recursive: true, mode: 0o700 });
  }
  return join(folder, `${stem(String(record.session))}.jsonl`);
}

let flock: ((fd: number, operation: number) => number) | undefined;

// One line added to a log file under an exclusive lock, so lines that hooks write at the same moment
// never mix. The lock is tried until the deadline.
function append(path: string, line: Buffer, deadline: number): void {
  flock ??= dlopen(process.platform === "darwin" ? "libc.dylib" : "libc.so.6", {
    flock: { args: [FFIType.i32, FFIType.i32], returns: FFIType.i32 },
  }).symbols.flock;
  let fd: number | undefined;
  for (let tries = OPEN_TRIES; fd === undefined; tries--) {
    try {
      fd = openSync(path, "a", 0o600);
    } catch (error) {
      if (tries <= 1 || !(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
    }
  }
  try {
    while (flock(fd, LOCK_EX | LOCK_NB) !== 0) {
      if (Date.now() > deadline) return;
      Bun.sleepSync(2);
    }
    for (let done = 0; done < line.length; ) done += writeSync(fd, line, done);
  } finally {
    closeSync(fd);
  }
}

async function readInput(): Promise<Buffer | undefined> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of Bun.stdin.stream()) {
    total += chunk.length;
    if (total > INPUT_MAX) return undefined;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function main(path: string | undefined): Promise<void> {
  const deadline = Date.now() + DEADLINE;
  if (!path?.startsWith("/")) return;
  const config = new TextDecoder().decode(readFileSync(path));
  if (readKey(config, "ATLAS_COMPOUND_LOG") !== "1") return; // the launcher checked; a direct call gets the same answer
  const tag = machine(config);
  const raw = await readInput();
  if (!raw) return;
  const event: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw));
  if (!isObject(event)) return;
  const record = build(event, tag, () => brainOf(config));
  const line = record && encode(record);
  if (record && line) append(logFile(config, tag, record), line, deadline);
}

if (import.meta.main) {
  // One deadline for all of it, for a writer that holds stdin open.
  setTimeout(() => process.exit(0), DEADLINE).unref();
  try {
    await main(process.argv[2]);
  } catch {
    // a bad event, a config that cannot be read, a folder that cannot be made: nothing is logged
  }
  process.exit(0);
}
