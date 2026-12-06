// Copy another machine's tree of logs, eval runs or feedback entries beside this machine's.
//
//   bun --no-env-file --config=/dev/null pull.ts [--dry-run] <rsync source> <local folder>
//
//   <rsync source>   the other machine's folder, named after its machine tag:
//                    server:.local/state/atlas/compound/logs/server
//   <local folder>   the folder on this machine that holds one folder per machine, one of the
//                    folders `query.ts --paths` lists: ~/.local/state/atlas/compound/logs
//
// It runs rsync from the source into <local folder>/<tag>/ and prints what arrived: over ssh when the
// source names a host, as a local copy otherwise. Every record and every path carries its machine's
// tag, so the copy only ever adds to or updates that machine's own files. It takes no rsync option (so
// never `--delete`), never replaces a file that is newer on this side (`--update`), copies regular
// files and folders only (no link, no device, no named pipe), never writes into this machine's own
// folder (its tag is read from the config file, as the log hook reads it), and writes only into a
// folder analytics reads. The data moves between two machines of the user and nowhere else.
import { statSync } from "node:fs";
import { constants } from "node:os";
import { basename, dirname, join } from "node:path";
import { ConfigError, expandUser, MACHINE, machine, realpathLoose } from "../../setup/tools/config.ts";
import { cli, type Found, sources, Stop, writeAll } from "./query.ts";

const USAGE = "Usage: pull.ts [--dry-run] <rsync source> <local folder>";
const TREES = ["logs", "evals", "feedback"]; // folders that hold one folder per machine: never a machine's tag

export class Refused extends Error {}

// Python's repr() of a string, for a message.
const repr = (text: string) =>
  text.includes("'") && !text.includes('"') ? `"${text.replaceAll("\\", "\\\\")}"` : `'${text.replaceAll("\\", "\\\\").replaceAll("'", "\\'")}'`;

const isDir = (path: string) => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};

// [the real paths of the folders a pull may write into, the real path of the folder whose subfolders
// may be written into too]: the log's folder, every folder of eval runs and of feedback that analytics
// reads, and the data folder's evals/<plugin>/ for a plugin no configured checkout holds.
export function folders(found: Found): [Set<string>, string] {
  const evalsRoot = realpathLoose(join(found.data, "evals"));
  const places = [found.logs, ...found.evals.filter((p) => p.place === "plugin").map((p) => p.folder), ...found.feedback.map((p) => p.folder)];
  return [new Set([...places.map(realpathLoose), evalsRoot]), evalsRoot];
}

// [source, destination, dry run] for the arguments, or Refused with what is wrong. `own` holds this
// machine's tags: a source named after one is refused.
export function plan(argv: string[], own: string[], allowed: Set<string>, evalsRoot?: string): [string, string, boolean] {
  const dry = argv.filter((a) => a === "--dry-run" || a === "-n");
  const rest = argv.filter((a) => a !== "--dry-run" && a !== "-n");
  if (rest.some((a) => a.startsWith("-"))) throw new Refused(`No rsync option is taken here (a pull never deletes): ${USAGE}`);
  if (rest.length !== 2 || !rest.every(Boolean)) throw new Refused(USAGE);
  const source = rest[0].replace(/\/+$/, "");
  const parts = source.replaceAll(":", "/").split("/");
  const tag = parts.at(-1)!, kind = parts.length > 1 ? parts.at(-2)! : "";
  if (!MACHINE.test(tag) || TREES.includes(tag)) throw new Refused(`The source must end in the other machine's tag (logs/<tag>): ${repr(tag)} is not one`);
  if (own.includes(tag)) throw new Refused(`${tag} is this machine's own tag: a pull never writes into this machine's folder`);
  const local = realpathLoose(expandUser(rest[1]));
  if (!isDir(local)) throw new Refused(`${rest[1]} is not a folder on this machine`);
  if (basename(local) === tag || own.includes(basename(local))) throw new Refused(`${local} is one machine's folder: give the folder that holds it`);
  if (!allowed.has(local) && dirname(local) !== evalsRoot) {
    throw new Refused(`${local} is not a folder analytics reads: give one that \`query.ts --paths\` lists`);
  }
  if (basename(local) !== kind) {
    throw new Refused(`The two sides are not the same folder: the source is ${kind}/${tag}, so the local folder `
      + `must be the one named ${kind}, not ${basename(local)}`);
  }
  return [`${source}/`, join(local, tag), dry.length > 0];
}

export function main(argv: string[]): number {
  let source: string, target: string, dry: boolean;
  try {
    const [allowed, evalsRoot] = folders(sources());
    [source, target, dry] = plan(argv, [machine(false)], allowed, evalsRoot);
  } catch (error) {
    if (!(error instanceof Refused || error instanceof ConfigError || error instanceof Stop)) throw error;
    writeAll(2, error.message + "\n");
    return 2;
  }
  const rsync = Bun.which("rsync");
  if (!rsync) {
    writeAll(2, "rsync is not installed\n");
    return 3;
  }
  // --update: a file that is newer here (this side went on with it) is never replaced by an older copy.
  const command = [rsync, "-a", "--update", "--no-links", "--no-devices", "--no-specials", "-i", ...(dry ? ["--dry-run"] : []), "--", source, `${target}/`];
  const done = Bun.spawnSync(command, { stdout: "pipe", stderr: "pipe" });
  const files = done.stdout.toString().split("\n").filter((line) => [">f", "<f", "cf"].includes(line.slice(0, 2)));
  writeAll(1, files.map((line) => line + "\n").join(""));
  const status = done.exitCode ?? 128 + (done.signalCode ? constants.signals[done.signalCode] : 0);
  if (status) {
    writeAll(2, (done.stderr.toString().trim() || `rsync ended with status ${status}`) + "\n");
    return status;
  }
  writeAll(1, `${files.length} file(s) ${dry ? "would arrive" : "arrived"} in ${target}\n`);
  return 0;
}

if (import.meta.main) await cli(Promise.resolve(main(process.argv.slice(2))));
