// Supervise version probes and the native plugin eval command in their own process groups.
import { spawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { constants as os } from "node:os";

const GONE = 5_000; // milliseconds a group gets to end after SIGTERM, before SIGKILL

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
function startGroup(argv: string[], options: SpawnOptions): ChildProcess {
  const proc = spawn(argv[0], argv.slice(1), { ...options, detached: true });
  live.add(proc);
  ends.set(proc, new Promise((resolve) => {
    proc.once("exit", (code, sig) => resolve(code ?? -(sig ? os.signals[sig] : 1)));
    proc.once("error", () => resolve(127));
  }));
  return proc;
}

// The exit code, or minus the signal that ended it.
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
async function stopGroup(proc: ChildProcess): Promise<void> {
  if (signal(proc, "SIGTERM")) {
    const until = Date.now() + GONE;
    while (Date.now() < until && signal(proc, 0)) await Bun.sleep(50);
    signal(proc, "SIGKILL");
  }
  await exited(proc);
  live.delete(proc);
}

// However `body` ends, the whole group ends with it, a grandchild that outlived the CLI included.
export async function supervised<T>(argv: string[], options: SpawnOptions, body: (proc: ChildProcess) => Promise<T>): Promise<T> {
  const proc = startGroup(argv, options);
  try {
    return await body(proc);
  } finally {
    await stopGroup(proc);
  }
}
