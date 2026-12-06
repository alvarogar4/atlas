// Command-line flags as argparse reads them: `--flag value`, `--flag=value`, a unique prefix of a
// flag, flags that take several values, `--` before the values passed through. An error prints the
// usage and the reason and exits 2; `-h` prints the help and exits 0.

export type Flag = {
  names: string[]; // "--versions", then any alias
  kind?: "string" | "int" | "float" | "bool";
  many?: "extend" | "append"; // extend: one or more values per use; append: one value per use
  default?: unknown;
  metavar?: string;
  help?: string;
};

export type Parsed = Record<string, unknown> & { rest: string[] };

export class Usage extends Error {}

function key(flag: Flag): string {
  return flag.names[0].replace(/^--/, "").replaceAll("-", "_");
}

function looksLikeFlag(arg: string): boolean {
  return arg.startsWith("-") && arg.length > 1 && !/^-\d+$|^-\d*\.\d+$/.test(arg);
}

function convert(flag: Flag, value: string): unknown {
  if (flag.kind === "int") {
    if (!/^\s*[+-]?\d+\s*$/.test(value)) throw new Usage(`argument ${flag.names.join("/")}: invalid int value: '${value}'`);
    return Number.parseInt(value, 10);
  }
  if (flag.kind === "float") {
    const text = value.trim().toLowerCase();
    if (/^[+-]?(?:inf|infinity)$/.test(text)) return text.startsWith("-") ? -Infinity : Infinity;
    if (/^[+-]?nan$/.test(text)) return Number.NaN;
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/.test(text)) throw new Usage(`argument ${flag.names.join("/")}: invalid float value: '${value}'`);
    return Number(text);
  }
  return value;
}

export function usage(prog: string, flags: Flag[], positional?: string): string {
  const parts = flags.map((f) => (f.kind === "bool" ? `[${f.names[0]}]` : `[${f.names[0]} ${f.metavar ?? key(f).toUpperCase()}${f.many === "extend" ? " ..." : ""}]`));
  return `usage: ${prog} [-h] ${parts.join(" ")}${positional ? ` [-- ${positional} ...]` : ""}`;
}

export function help(prog: string, description: string, flags: Flag[], positional?: string): string {
  const lines = [usage(prog, flags, positional), "", description, "", "options:", "  -h, --help  show this help message and exit"];
  for (const f of flags) lines.push(`  ${f.names.join(", ")}${f.kind === "bool" ? "" : ` ${f.metavar ?? key(f).toUpperCase()}`}${f.help ? `  ${f.help}` : ""}`);
  return lines.join("\n") + "\n";
}

// Read `argv` against `flags`. When `positional` is named, stray values and the values after `--` go
// to `rest`; without it they are unrecognized arguments, `--` included. Throws Usage with argparse's
// wording.
export function parseFlags(argv: string[], flags: Flag[], positional?: string): Parsed {
  const out: Parsed = { rest: [] };
  for (const f of flags) out[key(f)] = f.many ? [...((f.default as unknown[]) ?? [])] : f.kind === "bool" ? false : f.default ?? null;
  const unknown: string[] = [];
  const find = (name: string): Flag | undefined => {
    const exact = flags.find((f) => f.names.includes(name));
    if (exact) return exact;
    const near = flags.filter((f) => f.names.some((n) => n.startsWith(name)));
    if (near.length > 1) throw new Usage(`ambiguous option: ${name} could match ${near.map((f) => f.names.find((n) => n.startsWith(name))).join(", ")}`);
    return near[0];
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--") {
      (positional ? out.rest : unknown).push(...argv.slice(positional ? i + 1 : i));
      break;
    }
    if (arg === "-h" || arg === "--help") throw new Usage("help");
    if (!looksLikeFlag(arg)) {
      (positional ? out.rest : unknown).push(arg);
      continue;
    }
    const eq = arg.indexOf("=");
    const name = eq > 0 ? arg.slice(0, eq) : arg;
    const flag = arg.startsWith("--") ? find(name) : undefined;
    if (!flag) {
      unknown.push(arg);
      continue;
    }
    const label = flag.names.join("/");
    if (flag.kind === "bool") {
      if (eq > 0) throw new Usage(`argument ${label}: ignored explicit argument '${arg.slice(eq + 1)}'`);
      out[key(flag)] = true;
      continue;
    }
    const values: string[] = [];
    if (eq > 0) values.push(arg.slice(eq + 1));
    else if (flag.many === "extend") while (i + 1 < argv.length && !looksLikeFlag(argv[i + 1]) && argv[i + 1] !== "--") values.push(argv[++i]);
    else if (i + 1 < argv.length && !looksLikeFlag(argv[i + 1])) values.push(argv[++i]);
    if (!values.length) throw new Usage(`argument ${label}: expected ${flag.many === "extend" ? "at least one argument" : "one argument"}`);
    const converted = values.map((v) => convert(flag, v));
    if (flag.many) (out[key(flag)] as unknown[]).push(...converted);
    else out[key(flag)] = converted[0];
  }
  if (unknown.length) throw new Usage(`unrecognized arguments: ${unknown.join(" ")}`);
  return out;
}

// Parse, or print what argparse prints and exit: 0 for -h, 2 for an error.
export function parseOrExit(prog: string, description: string, argv: string[], flags: Flag[], check?: (parsed: Parsed) => void, positional?: string): Parsed {
  try {
    const parsed = parseFlags(argv, flags, positional);
    check?.(parsed);
    return parsed;
  } catch (error) {
    if (!(error instanceof Usage)) throw error;
    if (error.message === "help") {
      process.stdout.write(help(prog, description, flags, positional));
      process.exit(0);
    }
    process.stderr.write(`${usage(prog, flags, positional)}\n${prog}: error: ${error.message}\n`);
    process.exit(2);
  }
}
