// Command-line flags: `--flag value` or `--flag=value`; a `many` flag takes one or more values per
// use and may repeat; with `positional`, what follows `--` is passed on in `rest`.

export type Flag = {
  names: string[]; // "--versions", then any alias
  kind?: "string" | "int" | "float" | "bool";
  many?: "extend" | "append";
  default?: unknown;
  metavar?: string;
  help?: string;
};

export type Parsed = Record<string, unknown> & { rest: string[] };

export class Usage extends Error {}

const key = (flag: Flag) => flag.names[0].slice(2).replaceAll("-", "_");

export function parseFlags(argv: string[], flags: Flag[], positional?: string): Parsed {
  const out: Parsed = { rest: [] };
  for (const f of flags) out[key(f)] = f.many ? [] : f.kind === "bool" ? false : (f.default ?? null);
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--" && positional) {
      out.rest = argv.slice(i + 1);
      break;
    }
    if (arg === "-h" || arg === "--help") throw new Usage("help");
    const eq = arg.indexOf("=");
    const name = eq > 0 ? arg.slice(0, eq) : arg;
    const flag = flags.find((f) => f.names.includes(name));
    if (!flag) throw new Usage(`unrecognized argument: ${arg}`);
    if (flag.kind === "bool") {
      out[key(flag)] = true;
      continue;
    }
    const values = eq > 0 ? [arg.slice(eq + 1)] : [];
    while (i + 1 < argv.length && !argv[i + 1].startsWith("--") && (flag.many === "extend" || !values.length)) values.push(argv[++i]);
    if (!values.length) throw new Usage(`${name} takes a value`);
    const typed = values.map((v) => {
      if (flag.kind !== "int" && flag.kind !== "float") return v;
      const n = Number(v);
      if (v.trim() === "" || Number.isNaN(n) || (flag.kind === "int" && !Number.isInteger(n))) throw new Usage(`${name} takes a number: ${v}`);
      return n;
    });
    if (flag.many) (out[key(flag)] as unknown[]).push(...typed);
    else out[key(flag)] = typed[0];
  }
  return out;
}

// Parse, or print the usage and exit: 0 for -h, 2 for an error.
export function parseOrExit(prog: string, description: string, argv: string[], flags: Flag[], check?: (parsed: Parsed) => void, positional?: string): Parsed {
  try {
    const parsed = parseFlags(argv, flags, positional);
    check?.(parsed);
    return parsed;
  } catch (error) {
    if (!(error instanceof Usage)) throw error;
    const lines = flags.map((f) => `  ${f.names.join(", ")}${f.kind === "bool" ? "" : ` ${f.metavar ?? key(f).toUpperCase()}`}${f.help ? `  ${f.help}` : ""}`);
    const usage = `usage: ${prog} [options]${positional ? ` [-- ${positional} ...]` : ""}`;
    if (error.message === "help") {
      process.stdout.write(`${usage}\n\n${description}\n\n${lines.join("\n")}\n`);
      process.exit(0);
    }
    process.stderr.write(`${usage}\n${prog}: error: ${error.message}\n`);
    process.exit(2);
  }
}
