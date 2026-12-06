// The children of a run (agents, judges, the native eval): each in a process group of its own,
// ended as a whole, and their output written with credentials redacted before it reaches a file.
import { spawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { accessSync, closeSync, constants, openSync, readFileSync, statSync, writeSync } from "node:fs";
import { constants as os } from "node:os";
import { join } from "node:path";
import { rules, SCAN } from "../../setup/tools/redact.ts";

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

// Where a window of text that starts at `start` ends, as redact() cuts: after its last line break,
// else its last space or tab, else at SCAN characters (never inside a character).
function cut(text: string, start: number): number {
  const end = start + SCAN;
  if (end >= text.length) return text.length;
  const window = text.slice(start, end);
  const line = window.lastIndexOf("\n");
  if (line > 0) return start + line + 1;
  const at = Math.max(window.lastIndexOf(" "), window.lastIndexOf("\t"));
  if (at > 0) return start + at + 1;
  const c = text.charCodeAt(end - 1);
  return c >= 0xd800 && c < 0xdc00 ? end - 1 : end;
}

// The rules of redact(text, net) applied to a text that arrives in pieces: the windows are the
// ones redact() would cut from the whole text, and a `check: after` hit or an open private key
// block carries from one window to the next. `push` returns what is safe to write now, `end` the rest.
export function textRedactor(net = false): { push(text: string): string; end(): string } {
  const active = rules().filter((rule) => net || !rule.net);
  const state = { after: active.map(() => false), open: active.map(() => false) };
  let held = "";
  const apply = (piece: string) => active.reduce((done, rule, i) => rule.apply(done, state, i), piece);
  const drain = (all: boolean) => {
    let out = "";
    while (held.length > SCAN || (all && held)) {
      const end = cut(held, 0);
      out += apply(held.slice(0, end));
      held = held.slice(end);
    }
    return out;
  };
  return {
    push(text: string) {
      held += text;
      return drain(false);
    },
    end: () => drain(true),
  };
}

// A child's output stream written to a file line by line, each line through `line` first. A line
// is written when its line break arrives; a last line without one when the stream ends. With
// `times`, the arrival time of each line goes there too, one per line.
export class LineSink {
  readonly #fd: number;
  readonly #times?: number;
  readonly #line: (text: string) => string;
  readonly #rest?: () => string;
  #held: Buffer[] = [];
  #last = 0;
  // The lines as they came, before `line`, with their times: what the stream parser reads.
  readonly lines: string[] = [];
  readonly offsets: string[] = [];

  constructor(path: string, line: (text: string) => string, times?: string, rest?: () => string) {
    this.#fd = openSync(path, "w");
    this.#times = times ? openSync(times, "w") : undefined;
    this.#line = line;
    this.#rest = rest;
  }

  push(chunk: Buffer, offset: number): void {
    let from = 0;
    for (let at = chunk.indexOf(10); at >= 0; at = chunk.indexOf(10, from)) {
      this.#held.push(chunk.subarray(from, at + 1));
      from = at + 1;
      this.#write(Buffer.concat(this.#held).toString("utf8"), offset);
      this.#held = [];
    }
    if (from < chunk.length) this.#held.push(Buffer.from(chunk.subarray(from)));
    this.#last = offset;
  }

  // Note something that is no output of the child (a CLI that is not installed).
  note(text: string): void {
    this.#write(text, this.#last);
  }

  end(): void {
    if (this.#held.length) this.#write(Buffer.concat(this.#held).toString("utf8"), this.#last);
    this.#held = [];
    const rest = this.#rest?.();
    if (rest) writeSync(this.#fd, rest);
    closeSync(this.#fd);
    if (this.#times !== undefined) closeSync(this.#times);
  }

  #write(text: string, offset: number): void {
    const out = this.#line(text);
    if (out) writeSync(this.#fd, out);
    if (this.#times === undefined) return;
    const at = offset.toFixed(2);
    writeSync(this.#times, `${at}\n`);
    this.lines.push(text.endsWith("\n") ? text.slice(0, -1) : text);
    this.offsets.push(at);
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
// it. Its stdout goes to `<base>.jsonl` (each line through `line`), the arrival time of each line to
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
  line: (text: string) => string,
): Promise<Captured> {
  const start = performance.now();
  const seconds = () => (performance.now() - start) / 1000;
  const redactor = textRedactor(false);
  const out = new LineSink(`${base}.jsonl`, line, `${base}.times`);
  const err = new LineSink(`${base}.stderr`, (text) => redactor.push(text), undefined, () => redactor.end());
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
