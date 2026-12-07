// The session and tool-call log hook, run as `bun hook.ts <config file>` by ../log-hook.sh
// when the config has ATLAS_COMPOUND_LOG=1. Reads one hook event on stdin and appends one line about
// it (record.ts) to <data folder>/logs/<machine>/<YYYY-MM>/<session>.jsonl. Keys come from the config
// file only, never from the environment. It prints nothing, sends nothing anywhere, and ends with
// status 0 whatever happens: an event it cannot read, or any error, writes nothing.
import { randomBytes } from "node:crypto";
import { closeSync, existsSync, linkSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import { home, makeBrain, statOf } from "./lookup";
import { build, encode, isObject, stem } from "./record";
import { flock, LOCK_EX, LOCK_NB } from "../../skills/setup/tools/lock";

const DEADLINE = 2000; // ms all of it may take: an agent waits for some hooks
const MACHINE = /^[a-z0-9][a-z0-9_-]{0,31}$/;

// One key of the config file: `KEY=value` or `export KEY=value`, quotes around the value dropped,
// a leading ~/ the home folder, the last line wins.
export function readKey(text: string, name: string): string | undefined {
  const pattern = new RegExp(`^\\s*(?:export\\s+)?${name}=(.*)$`);
  let value: string | undefined;
  for (const line of text.split("\n")) {
    const found = pattern.exec(line);
    if (!found) continue;
    value = found[1].trim();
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
  const path = join(stateDir(), "machine-id");
  const configured = readKey(config, "ATLAS_MACHINE");
  if (configured === undefined && !existsSync(path)) {
    mkdirSync(stateDir(), { recursive: true, mode: 0o700 });
    const mine = join(stateDir(), `.machine-id.${process.pid}.${randomBytes(4).toString("hex")}`);
    writeFileSync(mine, `machine-${randomBytes(4).toString("hex")}\n`, { mode: 0o600 });
    try {
      linkSync(mine, path);
    } catch {
      // another hook made it first
    } finally {
      unlinkSync(mine);
    }
  }
  const tag = configured ?? readFileSync(path, "utf8").trim();
  if (!MACHINE.test(tag)) throw new Error("no machine tag");
  return tag;
}

function brainOf(config: string) {
  const folder = readKey(config, "ATLAS_BRAIN_PATH");
  if (!folder || !statOf(folder)?.isDirectory()) return undefined;
  return makeBrain(folder, readKey(config, "ATLAS_QMD_CMD") ?? "", readKey(config, "ATLAS_OBSIDIAN_CMD") ?? "");
}

// <data folder>/logs/<machine>/<YYYY-MM>/<session>.jsonl, its folders made private. The data folder
// is ATLAS_COMPOUND_DATA, else the state folder.
function logFile(config: string, tag: string, record: Record<string, unknown>): string {
  const root = readKey(config, "ATLAS_COMPOUND_DATA") ?? stateDir();
  if (!root.startsWith("/")) throw new Error("ATLAS_COMPOUND_DATA is not absolute");
  const folder = join(root, "logs", tag, String(record.ts).slice(0, 7));
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  return join(folder, `${stem(String(record.session))}.jsonl`);
}

// One line added to a log file under an exclusive lock, so lines that hooks write at the same moment
// never mix. The lock is tried until the deadline.
function append(path: string, line: Buffer, deadline: number): void {
  const fd = openSync(path, "a", 0o600);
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

async function main(path: string | undefined): Promise<void> {
  const deadline = Date.now() + DEADLINE;
  if (!path?.startsWith("/")) return;
  const config = readFileSync(path, "utf8");
  if (readKey(config, "ATLAS_COMPOUND_LOG") !== "1") return; // the launcher checked; a direct call gets the same answer
  const tag = machine(config);
  const event: unknown = JSON.parse(await Bun.stdin.text());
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
