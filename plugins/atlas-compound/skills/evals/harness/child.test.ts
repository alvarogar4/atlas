// Children of a run: process groups that end whole, and output redacted before it is written.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { capture, LineSink, startGroup, exited, Stop, stopGroup, supervised } from "./child.ts";
import { redact, SCAN } from "../../setup/tools/redact.ts";
import { streamRedactor } from "../../setup/tools/redact-stream.ts";

let tmp = "";
const token = () => "gh" + "p_" + "a1B2".repeat(9);
// Every child runs on a throwaway home, state, cache and config.
const env = () => ({
  ...(process.env as Record<string, string>),
  HOME: tmp,
  XDG_STATE_HOME: join(tmp, "state"),
  XDG_CACHE_HOME: join(tmp, "cache"),
  XDG_CONFIG_HOME: join(tmp, "config"),
  ATLAS_CONFIG: join(tmp, "atlas.env"),
});
const sh = (script: string, marker = "evals-child-test") => ["/bin/sh", "-c", script, marker];

beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), "evals-child-"));
});
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

// Every process whose arguments carry the marker, and every member of the group.
function census(marker: string, group?: number): string[] {
  const all = spawnSync("ps", ["-eo", "pid=,args="], { encoding: "utf8" }).stdout.split("\n");
  const marked = all.filter((line) => line.includes(marker) && !line.includes("ps -eo"));
  const members = group ? spawnSync("ps", ["-o", "pid=", "-g", String(group)], { encoding: "utf8" }).stdout.trim() : "";
  return [...marked, ...(members ? [members] : [])];
}

async function gone(pid: number, seconds = 5): Promise<boolean> {
  const until = Date.now() + seconds * 1000;
  while (Date.now() < until) {
    const state = spawnSync("ps", ["-o", "stat=", "-p", String(pid)], { encoding: "utf8" }).stdout.trim();
    if (!state || state.startsWith("Z")) return true;
    await Bun.sleep(50);
  }
  return false;
}

// Each line redacted alone.
const plain = () => ({ push: (line: string) => redact(line, false), end: () => "" });

describe("capture", () => {
  test("keeps raw lines with their arrival times", async () => {
    const base = join(tmp, "timed");
    const result = await capture(sh("printf 'one\\n'; sleep .15; printf 'two'"), tmp, env(), base, 5, new Stop(), plain());
    expect(result.status).toBe("ok");
    expect(readFileSync(`${base}.jsonl`, "utf8")).toBe("one\ntwo");
    const offsets = readFileSync(`${base}.times`, "utf8").trim().split("\n").map(Number);
    expect(offsets.length).toBe(2);
    expect(offsets[1] - offsets[0]).toBeGreaterThanOrEqual(0.08);
  });

  test("a credential is redacted before its line reaches either file", async () => {
    const base = join(tmp, "live");
    const gate = join(tmp, "live-gate");
    const t = token();
    const half = t.slice(0, 12);
    const script =
      `printf '%s\\n' 'password=Hunter2-Q7 and ${t}'; printf '%s\\n' 'token ${t}' >&2; printf '%s' '${half}'; ` +
      `touch ${gate}.ready; while [ ! -e ${gate} ]; do sleep .05; done; printf '%s\\n' '${t.slice(12)} end'`;
    const running = capture(sh(script), tmp, env(), base, 10, new Stop(), plain());
    while (!existsSync(`${gate}.ready`)) await Bun.sleep(20);
    await Bun.sleep(100);
    const during = [readFileSync(`${base}.jsonl`, "utf8"), readFileSync(`${base}.stderr`, "utf8")];
    expect(during[0]).toBe("password=[redacted] and [redacted]\n");
    expect(during.join("").includes(half)).toBe(false);
    expect(during.join("").includes("Hunter2")).toBe(false);
    writeFileSync(gate, "");
    expect((await running).status).toBe("ok");
    expect(readFileSync(`${base}.jsonl`, "utf8")).toBe("password=[redacted] and [redacted]\n[redacted] end\n");
    expect(readFileSync(`${base}.stderr`, "utf8")).toBe("token [redacted]\n");
  });

  test("a private key block in stderr is redacted whole", async () => {
    const base = join(tmp, "pem");
    const kind = "RSA PRIVATE" + " KEY";
    const script = `printf '%s\\n' 'before' '-----BEGIN ${kind}-----' 'MIIEowIBAAKCAQEAx9' 'Zm9vYmFy' '-----END ${kind}-----' 'after' >&2; exit 3`;
    const result = await capture(sh(script), tmp, env(), base, 5, new Stop(), plain());
    expect(result).toMatchObject({ rc: 3, status: "error" });
    expect(readFileSync(`${base}.stderr`, "utf8")).toBe("before\n[redacted]\nafter\n");
  });

  test("statuses: timeout, quota, error, a CLI that is not installed", async () => {
    const silent = await capture(sh(`echo $$ > "${join(tmp, "silent.pid")}"; sleep 30; true`), tmp, env(), join(tmp, "silent"), 0.5, new Stop(), plain());
    expect(silent).toMatchObject({ status: "timeout", rc: -15 });
    // The trial's whole process group ends with it.
    const group = Number(readFileSync(join(tmp, "silent.pid"), "utf8"));
    const left = spawnSync("ps", ["-eo", "pgid="], { encoding: "utf8" }).stdout.split("\n").filter((pgid) => Number(pgid) === group);
    expect([group > 0, left]).toEqual([true, []]);
    const quota = await capture(sh("echo 'HTTP 402: insufficient funds' >&2; exit 1"), tmp, env(), join(tmp, "quota"), 5, new Stop(), plain());
    expect(quota.status).toBe("quota");
    const bad = await capture(sh("exit 7"), tmp, env(), join(tmp, "bad"), 5, new Stop(), plain());
    expect(bad).toMatchObject({ status: "error", rc: 7 });
    const absent = await capture(["/no/such/cli"], tmp, env(), join(tmp, "absent"), 5, new Stop(), plain());
    expect(absent).toMatchObject({ status: "error", rc: 127 });
    expect(readFileSync(join(tmp, "absent.stderr"), "utf8")).toBe("/no/such/cli: command not found\n");
  });

  test("a grandchild that closes its output and outlives the CLI ends with the trial", async () => {
    const pidFile = join(tmp, "grandchild.pid");
    const marker = "evals-grandchild-marker";
    const script = `sleep 30 >/dev/null & echo $! > ${pidFile}; echo done`;
    const result = await capture(sh(script, marker), tmp, env(), join(tmp, "orphan"), 10, new Stop(), plain());
    expect(result.status).toBe("ok");
    expect(await gone(Number(readFileSync(pidFile, "utf8")), 1)).toBe(true);
  });

  test("the run's stop ends the child and its group", async () => {
    const stop = new Stop();
    const marker = "evals-stop-marker";
    const running = capture(sh("sleep 30 & sleep 30", marker), tmp, env(), join(tmp, "stopped"), 30, stop, plain());
    while (!census(marker).length) await Bun.sleep(20);
    stop.set();
    const result = await running;
    expect(result.status).toBe("timeout");
    expect(result.secs).toBeLessThan(30);
    expect(census(marker)).toEqual([]);
  });
});

describe("lines", () => {
  test("a line ends at \\n, \\r\\n or a lone \\r, wherever the chunks of the stream are cut, and is written ending in \\n", () => {
    const text = "one\r\ntwo\rthree\n\nfour\r\rfive";
    const want = ["one", "two", "three", "", "four", "", "five"];
    for (let size = 1; size <= text.length; size++) {
      const base = join(tmp, `cr-${size}`);
      const sink = new LineSink(`${base}.jsonl`, plain(), `${base}.times`);
      for (let at = 0; at < text.length; at += size) sink.push(Buffer.from(text.slice(at, at + size)), at / 100);
      sink.end();
      const times = readFileSync(`${base}.times`, "utf8").trimEnd().split("\n");
      expect([size, sink.lines, readFileSync(`${base}.jsonl`, "utf8"), times.length, sink.offsets]).toEqual([size, want, `${want.join("\n")}`, want.length, times]);
    }
  });

  test("a stream whose lines end in a lone \\r is read line by line", async () => {
    const base = join(tmp, "cr");
    const result = await capture(sh("printf '{\"type\":\"system\"}\\r{\"type\":\"result\"}\\r'"), tmp, env(), base, 5, new Stop(), plain());
    expect([result.status, result.lines, readFileSync(`${base}.jsonl`, "utf8"), readFileSync(`${base}.times`, "utf8").split("\n").length - 1]).toEqual([
      "ok",
      ['{"type":"system"}', '{"type":"result"}'],
      '{"type":"system"}\n{"type":"result"}\n',
      2,
    ]);
  });
});

describe("process groups", () => {
  test("no process of the group outlives success, failure or a stop", async () => {
    for (const [label, body] of [
      ["success", async () => "fine"],
      ["failure", async () => {
        throw new Error("body failed");
      }],
    ] as const) {
      const marker = `evals-group-${label}`;
      let group = 0;
      const done = supervised(sh("sleep 30 & sleep 30", marker), { stdio: "ignore", env: env() }, async (proc) => {
        group = proc.pid ?? 0;
        while (!census(marker).length) await Bun.sleep(20);
        return body();
      });
      await done.catch(() => undefined);
      expect([label, census(marker, group)]).toEqual([label, []]);
    }
  });

  test("a group that ended by itself is reaped with its exit code", async () => {
    const proc = startGroup(sh("exit 4"), { stdio: "ignore", env: env() });
    expect(await exited(proc)).toBe(4);
    await stopGroup(proc);
  });
});

describe("streamRedactor", () => {
  // A seeded generator, so a failing split can be replayed.
  const random = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let x = Math.imul(seed ^ (seed >>> 15), seed | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 2 ** 32;
  };

  test("the pieces of a text redact as the whole text does, wherever the text is split", () => {
    const kind = "OPENSSH PRIVATE" + " KEY";
    const key = Array.from({ length: 60 }, (_, i) => `b3BlbnNzaC1rZXktdjEAAAAA${i}`).join("\n");
    const filler = (n: number) => Array.from({ length: n }, (_, i) => `line ${i} of filler text`);
    const texts = [
      ["mysql -u root", ...filler(200), "-p Hunter2Q7x", `-----BEGIN ${kind}-----`, key, `-----END ${kind}-----`, `token ${token()}`, ""].join("\n"),
      // A private key block that crosses the end of a window, and a line longer than a window.
      [...filler(150).map((l) => l.slice(0, SCAN / 160)), `-----BEGIN ${kind}-----`, key, `-----END ${kind}-----`, "x".repeat(SCAN + 100), `commit ${"ab12".repeat(10)}`].join("\n"),
      `short ${token()} text`,
    ];
    for (const net of [false, true]) {
      for (const [n, text] of texts.entries()) {
        for (let seed = 1; seed <= 20; seed++) {
          const next = random(seed * 31 + n);
          const pieces = streamRedactor(net);
          let out = "";
          for (let at = 0; at < text.length; ) {
            const size = 1 + Math.floor(next() * (next() < 0.5 ? 40 : 3 * SCAN));
            out += pieces.push(text.slice(at, at + size));
            at += size;
          }
          out += pieces.end();
          expect([net, n, seed, out === redact(text, net)]).toEqual([net, n, seed, true]);
        }
      }
    }
    expect(redact(texts[0], false).includes("Hunter2Q7x") || redact(texts[0], false).includes("b3BlbnNz")).toBe(false);
  });
});
