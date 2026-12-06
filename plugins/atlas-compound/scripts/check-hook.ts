// Setup's check after `log on`: does an event reach the log?
//
//   bun check-hook.ts [CONFIG]     the Atlas config file (default: the one the tools use)
//
// Sends one made-up event, a prompt of a session named `atlas-compound-check-<random>` with no text of
// yours in it, through log-hook.sh the way an agent does, looks for its line in the log folder, removes
// the file it made, and prints one line: `LOGGED`, or `NOT LOGGED: <why, and what to do>`. Exits 0
// when the line arrived, 1 when it did not.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync, realpathSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { bunPath, ConfigError, configPath, logRoot, machine, readKey } from "../skills/setup/tools/config";

const quote = (text: string) => (/^[\w@%+=:,./-]+$/.test(text) ? text : `'${text.replaceAll("'", `'"'"'`)}'`);

// What stopped the line, in the order the hook meets it.
function whyNot(config: string): string {
  if (readKey("ATLAS_COMPOUND_LOG", false, config) !== "1") return "the log is off in the config (ATLAS_COMPOUND_LOG is not 1): turn it on first";
  try {
    machine(false, config);
  } catch (error) {
    if (error instanceof ConfigError) return `this machine's tag cannot be read: ${error.message}`;
    throw error;
  }
  const bun = bunPath();
  if (!bun) return "no Bun on PATH, in ~/.bun/bin or in Homebrew's folders: install it from https://bun.sh";
  return `the hook ran and wrote nothing: check that \`${quote(bun)} --version\` runs and the data folder ${logRoot(false, config)} can be written`;
}

export function main(argv: string[]): number {
  const config = argv[0] ?? configPath();
  if (!config.startsWith("/")) {
    console.log("NOT LOGGED: the config path must start with /");
    return 1;
  }
  const session = `atlas-compound-check-${randomBytes(6).toString("hex")}`;
  const event = JSON.stringify({ hook_event_name: "UserPromptSubmit", session_id: session, cwd: "/", prompt: "setup check" });
  spawnSync("sh", [join(import.meta.dir, "log-hook.sh")], { input: event, env: { ...process.env, ATLAS_CONFIG: config }, timeout: 30_000, cwd: "/" });
  let logged = false;
  try {
    const root = join(realpathSync.native(logRoot(false, config)), "logs", machine(false, config));
    for (const month of existsSync(root) ? readdirSync(root) : []) {
      const path = join(root, month, `${session}.jsonl`);
      if (!existsSync(path)) continue;
      logged ||= readFileSync(path, "utf8").includes(session);
      unlinkSync(path);
    }
  } catch {
    // no data folder, no tag: not logged
  }
  console.log(logged ? "LOGGED" : `NOT LOGGED: ${whyNot(config)}`);
  return logged ? 0 : 1;
}

if (import.meta.main) process.exit(main(process.argv.slice(2)));
