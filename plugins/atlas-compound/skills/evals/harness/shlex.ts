// Shell words as a POSIX shell splits a line: quotes and backslashes. With `operators`, the
// operators ; & | ( ) < > and line breaks are words of their own and a `#` comment is left out.
// An open quote throws.
const OPERATORS = ";&|()<>\n";

export function shellWords(line: string, operators = false): string[] {
  const words: string[] = [];
  let word = "";
  let quoted = false;
  const push = () => {
    if (word || quoted) words.push(word);
    [word, quoted] = ["", false];
  };
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "'" || c === '"') {
      let j = i + 1;
      for (; j < line.length && line[j] !== c; j++) {
        if (c === '"' && line[j] === "\\" && `"\\`.includes(line[j + 1] ?? "")) j++;
        word += line[j];
      }
      if (j >= line.length) throw new Error("No closing quotation");
      [quoted, i] = [true, j];
    } else if (c === "\\") {
      if (i + 1 >= line.length) throw new Error("No escaped character");
      word += line[++i];
    } else if (operators && OPERATORS.includes(c)) {
      push();
      let op = c;
      while (i + 1 < line.length && OPERATORS.includes(line[i + 1])) op += line[++i];
      words.push(op);
    } else if (" \t\r\n".includes(c)) push();
    else if (operators && c === "#" && !word && !quoted) {
      const end = line.indexOf("\n", i);
      i = end < 0 ? line.length : end - 1;
    } else word += c;
  }
  push();
  return words;
}

export function shlexSplit(text: string): string[] {
  return shellWords(text);
}
