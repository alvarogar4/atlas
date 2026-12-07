// Grader patterns keep the meaning Python's `re` gave them: the harness read them with Python first.
// pyRegExp() translates one to a JavaScript regular expression with flags `iu` (case ignored, as
// with re.I): \w, \d, \s and \b are Unicode ones, `.` stops only at a newline, `$` also matches
// before a final newline, \A and \Z are the ends of the text, an octal escape is a character, a
// backslash before a punctuation mark keeps the mark, and a `{` or `}` that is no repeat is a
// character. The inline flags i, m and s work as in Python, on a group (`(?s:…)`, `(?-i:…)`) or from
// the start of the pattern (`(?m)`): under m, `^` and `$` also match next to a \n and no other line
// break, and under s, `.` also matches a \n. `(?P<name>…)` and `(?P=name)` name a group. A pattern
// that Python's `re` refuses (a bad escape, a bad range, flags past the start), one with the inline
// flag a, L or x, or one that JavaScript cannot run, throws.

const WORD = String.raw`\p{L}\p{N}_`; // str.isalnum() or _
const SPACE = String.raw`\t-\r\x1c-\x20\x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000`; // str.isspace()
const ANY = String.raw`[\s\S]`;
const IS_WORD = `[${WORD}]`;
const BOUNDARY = `(?:(?<=${IS_WORD})(?!${IS_WORD})|(?<!${IS_WORD})(?=${IS_WORD}))`;
// Python 3.13's \B never matches in an empty text.
const NOT_BOUNDARY = `(?:(?<=${IS_WORD})(?=${IS_WORD})|(?<!${IS_WORD})(?!${IS_WORD})(?:(?<=${ANY})|(?=${ANY})))`;

// What a class escape puts in a class: its members, and whether the escape is their complement.
const SETS: Record<string, [members: string, negated: boolean]> = {
  w: [WORD, false], W: [WORD, true], d: [String.raw`\p{Nd}`, false], D: [String.raw`\P{Nd}`, false], s: [SPACE, false], S: [SPACE, true],
};
const CONTROL: Record<string, number> = { a: 7, f: 12, n: 10, r: 13, t: 9, v: 11, "\\": 92 };
const SYNTAX = "^$\\.*+?()[]{}|/"; // what JavaScript's `u` flag lets a backslash escape outside a class

type Atom = { char: number; text: string } | { set: [string, boolean] } | { text: string };

const hex = (code: number) => `\\u{${code.toString(16)}}`;

export function pyRegExp(pattern: string): RegExp {
  return new RegExp(translate(pattern), "iu");
}

function translate(pattern: string): string {
  const s = Array.from(pattern);
  let i = 0;
  const take = (n: number, ok: RegExp) => {
    let found = "";
    while (found.length < n && i < s.length && ok.test(s[i])) found += s[i++];
    return found;
  };
  const char = (code: number): Atom => ({ char: code, text: hex(code) });
  const numbered = (digits: string, size: number, what: string): Atom => {
    if (digits.length !== size) throw new Error(`incomplete escape \\${what}${digits}`);
    const code = parseInt(digits, 16);
    if (code > 0x10ffff) throw new Error(`bad escape \\${what}${digits}`);
    return char(code);
  };
  const octal = (digits: string): Atom => {
    const code = parseInt(digits, 8);
    if (code > 0o377) throw new Error(`octal escape value \\${digits} outside of range 0-0o377`);
    return char(code);
  };

  // The escape after a backslash, as Python reads it in a class or outside one.
  const escape = (inClass: boolean): Atom => {
    const c = s[i++];
    if (c === undefined) throw new Error("bad escape (end of pattern)");
    if (inClass && c === "b") return char(8);
    if (!inClass && c === "b") return { text: BOUNDARY };
    if (!inClass && c === "B") return { text: NOT_BOUNDARY };
    if (!inClass && c === "A") return { text: `(?<!${ANY})` };
    if (!inClass && c === "Z") return { text: `(?!${ANY})` };
    if (Object.hasOwn(SETS, c)) return { set: SETS[c] };
    if (Object.hasOwn(CONTROL, c)) return char(CONTROL[c]);
    if (c === "x") return numbered(take(2, /[0-9a-f]/i), 2, c);
    if (c === "u") return numbered(take(4, /[0-9a-f]/i), 4, c);
    if (c === "U") return numbered(take(8, /[0-9a-f]/i), 8, c);
    if (inClass && /[0-7]/.test(c)) return octal(c + take(2, /[0-7]/));
    if (!inClass && c === "0") return octal(c + take(2, /[0-7]/));
    if (!inClass && /[1-9]/.test(c)) {
      let digits = c;
      if (/[0-9]/.test(s[i] ?? "")) {
        digits += s[i++];
        if (/^[0-7]{2}$/.test(digits) && /[0-7]/.test(s[i] ?? "")) return octal(digits + s[i++]);
      }
      return { text: `(?:\\${digits})` }; // a group reference, one atom for a repeat that follows
    }
    if (/[0-9A-Za-z]/.test(c)) throw new Error(`bad escape \\${c}`);
    return char(c.codePointAt(0) ?? 0);
  };

  const klass = (): string => {
    const negate = s[i] === "^";
    if (negate) i++;
    const members: string[] = [];
    const complements: string[] = [];
    const add = (atom: Atom) => {
      if ("set" in atom) (atom.set[1] ? complements : members).push(atom.set[0]);
      else members.push(atom.text);
    };
    const atom = (c: string): Atom => (c === "\\" ? escape(true) : char(c.codePointAt(0) ?? 0));
    for (let first = true; ; first = false) {
      const start = i;
      const c = s[i++];
      if (c === undefined) throw new Error("unterminated character set");
      if (c === "]" && !first) break;
      const low = atom(c);
      if (s[i] !== "-") {
        add(low);
        continue;
      }
      i++;
      const next = s[i++];
      if (next === undefined) throw new Error("unterminated character set");
      if (next === "]") {
        add(low);
        members.push("\\-");
        break;
      }
      const high = atom(next);
      if (!("char" in low) || !("char" in high) || high.char < low.char) throw new Error(`bad character range ${s.slice(start, i).join("")}`);
      members.push(`${low.text}-${high.text}`);
    }
    if (!complements.length) return `[${negate ? "^" : ""}${members.join("")}]`;
    // A complement (\W, \S) cannot sit inside a class under `u`: the class becomes a choice.
    const choices = [...(members.length ? [`[${members.join("")}]`] : []), ...complements.map((m) => `[^${m}]`)].join("|");
    return negate ? `(?:(?!${choices})${ANY})` : `(?:${choices})`;
  };

  // A `{` starts a repeat only as {m}, {m,}, {,n} or {m,n}; otherwise it is the character.
  const brace = (): string => {
    const start = i;
    const low = take(Infinity, /[0-9]/);
    const comma = s[i] === ",";
    if (comma) i++;
    const high = comma ? take(Infinity, /[0-9]/) : low;
    if ((!comma && !low) || s[i] !== "}") {
      i = start;
      return "\\{";
    }
    i++;
    return comma ? `{${low || 0},${high}}` : `{${low}}`;
  };

  let out = "";
  let flags = ""; // the inline flags in force here that the translation reads: m and s
  const outer: [string, string?][] = []; // the flags around each group still open, and its name
  const named = new Map<string, boolean>(); // each group name so far, and whether its group is closed

  // A group opens. An inline flag group sets the flags inside it, or, at the start of the pattern, for
  // all of it. The translation reads m and s itself; i goes on to JavaScript, which knows it.
  const group = (): string => {
    if (s[i] === "?" && s[i + 1] === "P" && (s[i + 2] === "<" || s[i + 2] === "=")) {
      const opens = s[i + 2] === "<";
      const end = s.indexOf(opens ? ">" : ")", i + 3);
      if (end < 0) throw new Error(`missing ${opens ? ">" : ")"}, unterminated name`);
      const name = s.slice(i + 3, end).join("");
      i = end + 1;
      if (!/^[\p{XID_Start}_]\p{XID_Continue}*$/u.test(name)) throw new Error(`bad character in group name '${name}'`);
      if (!opens) {
        if (!named.has(name)) throw new Error(`unknown group name '${name}'`);
        if (!named.get(name)) throw new Error("cannot refer to an open group");
        return `(?:\\k<${name}>)`;
      }
      if (named.has(name)) throw new Error(`redefinition of group name '${name}'`);
      named.set(name, false);
      outer.push([flags, name]);
      return `(?<${name}>`;
    }
    if (s[i] !== "?" || !/[aiLmsux-]/.test(s[i + 1] ?? "")) {
      outer.push([flags]);
      return "(";
    }
    i++;
    const on = take(Infinity, /[aiLmsux]/);
    const hyphen = s[i] === "-";
    if (hyphen) i++;
    const off = hyphen ? take(Infinity, /[aiLmsux]/) : "";
    const end = s[i++];
    if (hyphen && !off) throw new Error("missing flag");
    if (end !== ":" && (hyphen || end !== ")")) throw new Error(hyphen ? "missing :" : "missing -, : or )");
    const odd = [...on.replaceAll("u", ""), ...off].find((f) => !"ims".includes(f)); // u is Python's default for text
    if (odd) throw new Error(`the inline flag ${odd} is not supported here`);
    if ([...off].some((f) => on.includes(f))) throw new Error("bad inline flags: flag turned on and off");
    const set = (f: string) => (flags.includes(f) || on.includes(f)) && !off.includes(f);
    if (end === ")") {
      if (out || outer.length) throw new Error("global flags not at the start of the expression");
      flags = [..."ms"].filter(set).join("");
      return "";
    }
    outer.push([flags]);
    flags = [..."ms"].filter(set).join("");
    return on.includes("i") ? "(?i:" : off.includes("i") ? "(?-i:" : "(?:";
  };

  while (i < s.length) {
    const c = s[i++];
    if (c === "\\") {
      const atom = escape(false);
      out += "set" in atom ? `[${atom.set[1] ? "^" : ""}${atom.set[0]}]` : atom.text;
    } else if (c === "[") out += klass();
    else if (c === ".") out += flags.includes("s") ? ANY : "[^\\n]";
    else if (c === "^") out += flags.includes("m") ? "(?<![^\\n])" : "^";
    else if (c === "$") out += flags.includes("m") ? "(?![^\\n])" : `(?=\\n?(?!${ANY}))`;
    else if (c === "(") out += group();
    else if (c === ")") {
      const [around, name] = outer.pop() ?? [flags];
      flags = around;
      if (name) named.set(name, true);
      out += c;
    } else if (c === "{") out += brace();
    else if (c === "}" || c === "]") out += `\\${c}`;
    else out += c;
  }
  return out;
}

// The literal `c` as JavaScript reads it outside a class under `u`.
export function literal(c: string): string {
  return SYNTAX.includes(c) ? `\\${c}` : c;
}
