// JSON as Python's json module reads it: also the bare tokens NaN, Infinity and -Infinity, which
// Python writes for a float that is not a finite number. Files the earlier Python tools wrote may
// hold them; JSON.parse refuses the whole line. They are values only: as a property name, Python and
// this refuse the text.

// `reviver` is JSON.parse's, called after the tokens are numbers again.
export function parsePy(text: string, reviver?: (key: string, value: unknown, context?: { source?: string }) => unknown): unknown {
  try {
    return JSON.parse(text, reviver as never);
  } catch (error) {
    if (!/NaN|Infinity/.test(text)) throw error;
  }
  const mark = `\u0000py${Math.random().toString(36).slice(2)}:`;
  const tokens: Record<string, number> = { NaN: Number.NaN, Infinity: Number.POSITIVE_INFINITY, "-Infinity": Number.NEGATIVE_INFINITY };
  let out = "";
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      out += c;
      if (c === "\\") out += text[++i] ?? "";
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') {
      inString = true;
      out += c;
      continue;
    }
    const token = ["-Infinity", "Infinity", "NaN"].find((t) => text.startsWith(t, i));
    if (token) {
      out += JSON.stringify(mark + token);
      i += token.length - 1;
    } else out += c;
  }
  return JSON.parse(out, (key, value, context) => {
    if (key.startsWith(mark)) throw new SyntaxError(`${key.slice(mark.length)} is a value, not a property name`);
    const number = typeof value === "string" && value.startsWith(mark) ? tokens[value.slice(mark.length)] : value;
    return reviver ? reviver(key, number, number === value ? context : undefined) : number;
  });
}
