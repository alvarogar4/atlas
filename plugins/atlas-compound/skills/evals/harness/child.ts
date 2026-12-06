// The children of a run (agents, judges, the native eval): each in a process group of its own,
// ended as a whole, and their output written with credentials redacted before it reaches a file.
import { spawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { accessSync, closeSync, constants, openSync, readFileSync, statSync, writeSync } from "node:fs";
import { constants as os } from "node:os";
import { join } from "node:path";
import { SCAN } from "../../setup/tools/redact.ts";
import { streamRedactor } from "../../setup/tools/redact-stream.ts";

export const GONE = 5_000; // milliseconds a group gets to end after SIGTERM, before SIGKILL
// How a failed run says it ran out of money or quota (scanned in its redacted output).
export const QUOTA =
  /\b(?:http(?:[/ ]\d+(?:\.\d+)?)?[ \t\n\r\f\v]*(?:error[ \t\n\r\f\v]*|:[ \t\n\r\f\v]*)?402|402[ \t\n\r\f\v]+payment|insufficient|usage limit|rate limit|quota exceeded)\b/i;

const live = new Set<ChildProcess>();
const ends = new WeakMap<ChildProcess, Promise<number>>();

// The last net: a group still running when this process exits goes with it.
process.on("exit", () => {
  for (const proc of live) signal(proc, "SIGKILL");
});

// A flag every waiting child watches: set once, by a signal or by the end of the jobs.
export class Stop {
  #set = false;
  #wake: () => void = () => {};
  readonly signal = new Promise<void>((resolve) => (this.#wake = resolve));
  get isSet(): boolean {
    return this.#set;
  }
  set(): void {
    this.#set = true;
    this.#wake();
  }
}

// Start `argv` in a process group of its own (a new session: its group id is its pid).
export function startGroup(argv: string[], options: SpawnOptions): ChildProcess {
  const proc = spawn(argv[0], argv.slice(1), { ...options, detached: true });
  live.add(proc);
  ends.set(
    proc,
    new Promise((resolve) => {
      let done = false;
      proc.once("exit", (code, sig) => {
        done = true;
        resolve(code ?? -(sig ? os.signals[sig] : 1));
      });
      proc.once("error", () => {
        if (!done) resolve(127);
      });
    }),
  );
  return proc;
}

// The exit code, or minus the signal that ended it (as Python's Popen reports it).
export function exited(proc: ChildProcess): Promise<number> {
  return ends.get(proc) ?? Promise.resolve(-1);
}

function signal(proc: ChildProcess, sig: NodeJS.Signals | 0): boolean {
  if (!proc.pid) return false;
  try {
    process.kill(-proc.pid, sig);
    return true;
  } catch {
    return false; // the group is gone
  }
}

// End a process group: SIGTERM, up to GONE for it to go, then SIGKILL; the leader is reaped.
export async function stopGroup(proc: ChildProcess): Promise<void> {
  if (signal(proc, "SIGTERM")) {
    const until = Date.now() + GONE;
    while (Date.now() < until && signal(proc, 0)) await Bun.sleep(50);
    signal(proc, "SIGKILL");
  }
  await exited(proc);
  live.delete(proc);
}

// Python's `with supervised(argv) as proc`: however `body` ends, the whole group ends with it, so a
// grandchild that outlived the CLI (an MCP server) goes too.
export async function supervised<T>(argv: string[], options: SpawnOptions, body: (proc: ChildProcess) => Promise<T>): Promise<T> {
  const proc = startGroup(argv, options);
  try {
    return await body(proc);
  } finally {
    await stopGroup(proc);
  }
}

// Where a program is on this PATH, as the shell would find it; undefined when it is not there.
export function which(name: string, path = ""): string | undefined {
  const runnable = (file: string) => {
    try {
      accessSync(file, constants.X_OK);
      return statSync(file).isFile();
    } catch {
      return false;
    }
  };
  if (name.includes("/")) return runnable(name) ? name : undefined;
  return path
    .split(":")
    .map((dir) => join(dir || ".", name))
    .find(runnable);
}

// What turns a child's output into the text of its file, line by line: `push` takes the next line
// (with its "\n", except a last line the stream ended without) and returns the text that is final
// now; `end` returns the rest. A writer for a file with a `.times` beside it gives back as many
// line breaks as it is given, so each line keeps its arrival time.
export type Writer = { push(line: string): string; end(): string };

// A child's output stream written to a file line by line, through `writer`. A line ends at "\n",
// "\r\n" or a lone "\r" (as Python's text mode reads), and goes on as one line ending in "\n"; a last
// line without a line end goes when the stream ends. With `times`, the arrival time of each line
// goes there too, one per line, written with the line it belongs to.
export class LineSink {
  readonly #fd: number;
  readonly #times?: number;
  readonly #writer: Writer;
  #held: Buffer[] = [];
  #cr = false; // the last chunk ended in "\r": a "\n" that starts the next one ends no other line
  #last = 0;
  #waiting: string[] = []; // arrival times of the lines the writer still holds
  // The lines as they came, before the writer, with their times: what the stream parser reads.
  readonly lines: string[] = [];
  readonly offsets: string[] = [];

  constructor(path: string, writer: Writer, times?: string) {
    this.#fd = openSync(path, "w");
    this.#times = times ? openSync(times, "w") : undefined;
    this.#writer = writer;
  }

  push(chunk: Buffer, offset: number): void {
    let from = this.#cr && chunk[0] === 10 ? 1 : 0;
    this.#cr = false;
    for (let at = from; at < chunk.length; at++) {
      if (chunk[at] !== 10 && chunk[at] !== 13) continue;
      this.#held.push(chunk.subarray(from, at));
      this.#line(Buffer.concat(this.#held).toString("utf8"), "\n", offset);
      this.#held = [];
      if (chunk[at] === 13 && chunk[at + 1] === 10) at++;
      else if (chunk[at] === 13 && at === chunk.length - 1) this.#cr = true;
      from = at + 1;
    }
    if (from < chunk.length) this.#held.push(Buffer.from(chunk.subarray(from)));
    this.#last = offset;
  }

  // Note something that is no output of the child (a CLI that is not installed).
  note(text: string): void {
    this.#emit(this.#writer.push(text));
  }

  end(): void {
    if (this.#held.length) this.#line(Buffer.concat(this.#held).toString("utf8"), "", this.#last);
    this.#held = [];
    this.#emit(this.#writer.end());
    if (this.#times !== undefined) for (const at of this.#waiting.splice(0)) writeSync(this.#times, `${at}\n`);
    closeSync(this.#fd);
    if (this.#times !== undefined) closeSync(this.#times);
  }

  #line(text: string, end: string, offset: number): void {
    if (this.#times !== undefined) {
      const at = offset.toFixed(2);
      this.lines.push(text);
      this.offsets.push(at);
      this.#waiting.push(at);
    }
    this.#emit(this.#writer.push(text + end));
  }

  // Write what the writer gave back, and the arrival time of each line it completes.
  #emit(out: string): void {
    if (!out) return;
    writeSync(this.#fd, out);
    if (this.#times === undefined) return;
    let breaks = 0;
    for (let at = out.indexOf("\n"); at >= 0; at = out.indexOf("\n", at + 1)) breaks++;
    for (const at of this.#waiting.splice(0, breaks)) writeSync(this.#times, `${at}\n`);
  }
}

// Whether a file's text says the run hit a payment or quota limit: each line, scanned in
// overlapping windows so a long line is read whole.
export function saysQuota(path: string): boolean {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return false;
  }
  return text.split("\n").some((line) => {
    for (let start = 0; start < line.length; start += SCAN - 256) {
      if (QUOTA.test(line.slice(start, start + SCAN))) return true;
      if (start + SCAN >= line.length) break;
    }
    return false;
  });
}

export type Captured = { rc: number; secs: number; status: string; lines: string[]; offsets: string[] };

// Run one child to its end, its time limit or the run's stop, in a group of its own that ends with
// it. Its stdout goes to `<base>.jsonl` through `stdout`, the arrival time of each line to
// `<base>.times`, and its stderr to `<base>.stderr` with credentials redacted. A silent child, a
// partial line or a grandchild holding stdout still times out. A CLI that is not installed is an
// error with exit code 127.
export async function capture(
  argv: string[],
  cwd: string,
  env: Record<string, string>,
  base: string,
  timeout: number,
  stop: Stop,
  stdout: Writer,
): Promise<Captured> {
  const start = performance.now();
  const seconds = () => (performance.now() - start) / 1000;
  const out = new LineSink(`${base}.jsonl`, stdout, `${base}.times`);
  const err = new LineSink(`${base}.stderr`, streamRedactor(false));
  let rc = -1;
  let expired = false;
  const program = which(argv[0], env.PATH ?? process.env.PATH ?? "/bin:/usr/bin");
  try {
    if (!program) {
      err.note(`${argv[0]}: command not found\n`);
      rc = 127;
    } else if (stop.isSet) {
      expired = true;
    } else {
      const proc = startGroup([program, ...argv.slice(1)], { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
      const closed = (stream: NodeJS.ReadableStream | null) =>
        new Promise<void>((resolve) => (stream ? stream.once("close", resolve).once("end", resolve) : resolve()));
      proc.stdout?.on("data", (chunk: Buffer) => out.push(chunk, seconds()));
      proc.stderr?.on("data", (chunk: Buffer) => err.push(chunk, seconds()));
      const stdoutDone = closed(proc.stdout);
      const stderrDone = closed(proc.stderr);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const limit = new Promise<"limit">((resolve) => (timer = setTimeout(() => resolve("limit"), Math.max(0, timeout * 1000 - (performance.now() - start)))));
      const how = await Promise.race([Promise.all([stdoutDone, exited(proc)]).then(() => "done" as const), limit, stop.signal.then(() => "stop" as const)]);
      clearTimeout(timer);
      expired = how !== "done";
      await stopGroup(proc);
      rc = await exited(proc);
      // The group is gone; what is still in the pipes is read, for a short while at most.
      await Promise.race([Promise.all([stdoutDone, stderrDone]), Bun.sleep(2_000)]);
      proc.stdout?.destroy();
      proc.stderr?.destroy();
    }
  } finally {
    out.end();
    err.end();
  }
  const secs = Math.round(seconds() * 100) / 100;
  // Only a failed run can be a quota failure: files and answers may mention rate limits.
  const quota = !expired && rc !== 0 && (saysQuota(`${base}.stderr`) || saysQuota(`${base}.jsonl`));
  const status = expired ? "timeout" : rc === 0 ? "ok" : quota ? "quota" : "error";
  return { rc, secs, status, lines: out.lines, offsets: out.offsets };
}
