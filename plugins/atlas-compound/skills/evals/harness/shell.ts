// The programs a shell line starts, for the scorers. It splits the line as a shell does (quotes,
// operators, `$( )`, here-documents) and expands nothing: a `$name` or a `{a,b}` stays as written.
// reference/cases.md, "Tools", lists what it does not read.
import { basename } from "node:path";

// A program's words, quotes taken off, and whether it reads the output of the program before it. A
// file given with `<` is a word too, and `{}` stands for the files `xargs` hands over. `exec`: the `find`
// before it runs it.
export type Step = { argv: string[]; piped: boolean; exec?: boolean };

const KEYWORD = /^(?:if|then|elif|else|while|until|do|done|fi|time|!|\{|\}|exec|nohup|export|local|declare|readonly|typeset)$/;
// Programs that start the one named after their own options, with the options that take a value.
const LAUNCHERS: Record<string, string[]> = {
  command: [], env: ["-u", "-C", "-S", "--unset", "--chdir"], timeout: ["-s", "-k", "--signal", "--kill-after"], nice: ["-n"],
  npx: ["-p", "--package"], bunx: ["-p", "--package"], xargs: ["-I", "-n", "-P", "-L", "-d", "-s", "-E", "-a"],
};
const DEPTH = 8; // how deep `$( )` and `bash -c` are read

// The index of the `)` that closes the `(` at `at`, quotes skipped; the line's end when none does.
function closing(line: string, at: number): number {
  for (let j = at, depth = 0; j < line.length; j++) {
    const c = line[j];
    if (c === "\\") j++;
    else if (c === "'" || c === '"') {
      for (j++; j < line.length && line[j] !== c; j++) if (line[j] === "\\" && c === '"') j++;
    } else if (c === "(") depth++;
    else if (c === ")" && --depth === 0) return j;
  }
  return line.length;
}

// The programs a line starts, in order, `$( )` before the program it is a word of. A quote nothing
// closes runs to the line's end.
export function steps(line: string, depth = 0): Step[] {
  const out: Step[] = [];
  if (depth > DEPTH) return out;
  const vars = new Map<string, string>(); // what the line sets, for a program named by a variable (`q=/bin/x; "$q" y`)
  const start = (argv: string[], piped: boolean, exec = false) => {
    let i = 0;
    let handed = false;
    for (; i < argv.length; i++) {
      const set = /^(\w+)=(.*)$/s.exec(argv[i]);
      const name = basename(argv[i]);
      if (set) vars.set(set[1], set[2].includes("$") ? "" : set[2]); // a value with a `$` is not known here
      else if (Object.hasOwn(LAUNCHERS, name)) {
        if (name === "command" && /^-[vV]$/.test(argv[i + 1] ?? "")) return; // `command -v x` runs nothing
        while (argv[i + 1]?.startsWith("-")) i += LAUNCHERS[name].includes(argv[i + 1]) ? 2 : 1;
        if (name === "timeout") i++; // the duration
        handed ||= name === "xargs";
      } else if (!KEYWORD.test(argv[i])) break;
    }
    argv = argv.slice(i);
    if (!argv.length) return;
    const named = /^\$\{?(\w+)\}?$/.exec(argv[0]);
    if (named) argv[0] = vars.get(named[1]) || argv[0];
    if (handed) [argv, piped] = [[...argv, "{}"], false];
    const name = basename(argv[0]);
    const script = /^(?:ba|z|da)?sh$/.test(name) ? argv.findIndex((w) => /^-\w*c$/.test(w)) : -1;
    if (script > 0) return void out.push(...steps(argv[script + 1] ?? "", depth + 1));
    const at = name === "find" ? argv.findIndex((w) => /^-(?:exec|ok)(?:dir)?$/.test(w)) : -1;
    out.push({ argv: at > 0 ? argv.slice(0, at) : argv, piped, ...(exec && { exec }) });
    if (at > 0) start(argv.slice(at + 1), false, true);
  };

  let words: string[] = [];
  let [word, open, piped, target] = ["", false, false, ""]; // target: the redirection whose file is the next word
  const add = (text: string) => void ([word, open] = [word + text, true]);
  const flush = () => {
    if (open && (!target || target === "<")) words.push(word);
    if (open) target = "";
    [word, open] = ["", false];
  };
  const end = (pipe: boolean) => {
    flush();
    if (words.length) start(words, piped);
    [piped, words, target] = [pipe || (!words.length && piped), [], ""];
  };
  // The `$( )` at `at`: its programs run first, and it stays in the word as `$()`. Returns its end.
  const substitution = (at: number): number => {
    const to = closing(line, at + 1);
    const inner = line.slice(at + 2, to);
    if (!inner.startsWith("(")) out.push(...steps(/^\s*<[^<(]/.test(inner) ? `cat ${inner}` : inner, depth + 1)); // `$(<file)` prints the file, `$(( ))` is arithmetic
    add("$()");
    return to;
  };
  const docs: [string, boolean][] = []; // the here-documents whose text starts on the next line
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "\\") {
      if (line[++i] !== "\n") add(line[i] ?? "");
    } else if (c === "'") {
      const to = line.indexOf("'", i + 1);
      add(line.slice(i + 1, to < 0 ? line.length : to));
      i = to < 0 ? line.length : to;
    } else if (c === '"') {
      for (add(""), i++; i < line.length && line[i] !== '"'; i++) {
        if (line[i] === "$" && line[i + 1] === "(") i = substitution(i);
        else add(line[i] === "\\" && '"\\$`'.includes(line[i + 1]) ? line[++i] : line[i]);
      }
    } else if (c === "$" && line[i + 1] === "(") i = substitution(i);
    else if (c === " " || c === "\t" || c === "\r") flush();
    else if (c === "#" && !open) {
      const to = line.indexOf("\n", i);
      i = (to < 0 ? line.length : to) - 1;
    } else if (c === "<" || c === ">") {
      if (/^\d+$/.test(word)) [word, open] = ["", false]; // `2>`
      flush();
      const doc = /^<<(-?)[ \t]*(['"]?)\\?([\w.-]+)\2/.exec(line.slice(i, i + 99));
      if (doc) docs.push([doc[3], doc[1] === "-"]);
      else target = /^(?:<<<|>>|>&|<&|>\||[<>])/.exec(line.slice(i, i + 3))![0];
      i += (doc ? doc[0] : target).length - 1;
    } else if (c === "&" && line[i + 1] === ">") flush();
    else if (";&|()\n".includes(c)) {
      end(c === "|" && line[i + 1] !== "|" && line[i - 1] !== "|");
      for (const [word, tabs] of c === "\n" ? docs.splice(0) : []) {
        for (let text; i < line.length && text !== word;) {
          const to = line.indexOf("\n", i + 1);
          text = line.slice(i + 1, to < 0 ? line.length : to);
          if (tabs) text = text.replace(/^\t+/, "");
          i = to < 0 ? line.length : to;
        }
      }
    } else add(c);
  }
  end(false);
  return out;
}
