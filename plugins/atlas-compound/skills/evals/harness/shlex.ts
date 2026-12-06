// Python's shlex in POSIX mode with whitespace_split, the two ways the harness reads a shell line:
// shlexSplit() is shlex.split(), and Lexer with punctuation is shlex.shlex(punctuation_chars=...).
// An open quote or a final backslash throws, as Python's ValueError.

const QUOTES = "'\"";
const ESCAPE = "\\";
const ESCAPED_QUOTES = '"';

export type LexerOptions = { punctuation: string; whitespace: string; commenters: string };

export class Lexer {
  private readonly text: string;
  private readonly options: LexerOptions;
  private at = 0;
  private state: string | null = " ";
  private readonly pushback: string[] = []; // characters read ahead after punctuation

  constructor(text: string, options: LexerOptions) {
    this.text = text;
    this.options = options;
  }

  tokens(): string[] {
    const out: string[] = [];
    for (let token = this.read(); token !== null; token = this.read()) out.push(token);
    return out;
  }

  private next(): string {
    if (this.pushback.length) return this.pushback.pop() ?? "";
    return this.at < this.text.length ? this.text[this.at++] : "";
  }

  // A comment runs to the end of its line; the line break goes with it.
  private skipLine(): void {
    const end = this.text.indexOf("\n", this.at);
    this.at = end < 0 ? this.text.length : end + 1;
  }

  private read(): string | null {
    const { punctuation, whitespace, commenters } = this.options;
    let quoted = false;
    let escaped = " ";
    let token = "";
    for (;;) {
      const c = this.next();
      const state = this.state;
      if (state === null) {
        token = "";
        break;
      } else if (state === " ") {
        if (!c) {
          this.state = null;
          break;
        } else if (whitespace.includes(c)) {
          if (token || quoted) break;
        } else if (commenters.includes(c)) {
          this.skipLine();
        } else if (c === ESCAPE) {
          escaped = "a";
          this.state = c;
        } else if (punctuation.includes(c)) {
          token = c;
          this.state = "c";
        } else if (QUOTES.includes(c)) {
          this.state = c;
        } else {
          token = c;
          this.state = "a";
        }
      } else if (QUOTES.includes(state)) {
        quoted = true;
        if (!c) throw new Error("No closing quotation");
        if (c === state) this.state = "a";
        else if (c === ESCAPE && ESCAPED_QUOTES.includes(state)) {
          escaped = state;
          this.state = c;
        } else token += c;
      } else if (state === ESCAPE) {
        if (!c) throw new Error("No escaped character");
        // Inside quotes only the quote itself or the escape character may be escaped.
        if (QUOTES.includes(escaped) && c !== state && c !== escaped) token += state;
        token += c;
        this.state = escaped;
      } else {
        if (!c) {
          this.state = null;
          break;
        } else if (whitespace.includes(c)) {
          this.state = " ";
          if (token || quoted) break;
        } else if (commenters.includes(c)) {
          this.skipLine();
          this.state = " ";
          if (token || quoted) break;
        } else if (state === "c") {
          if (punctuation.includes(c)) token += c;
          else {
            if (!whitespace.includes(c)) this.pushback.push(c);
            this.state = " ";
            break;
          }
        } else if (QUOTES.includes(c)) {
          this.state = c;
        } else if (c === ESCAPE) {
          escaped = "a";
          this.state = c;
        } else if (!punctuation.includes(c)) {
          token += c;
        } else {
          this.pushback.push(c);
          this.state = " ";
          if (token || quoted) break;
        }
      }
    }
    return !quoted && token === "" ? null : token;
  }
}

// Python's shlex.split(text): POSIX rules, no comments.
export function shlexSplit(text: string): string[] {
  return new Lexer(text, { punctuation: "", whitespace: " \t\r\n", commenters: "" }).tokens();
}
