// The rules of redact() for a text that arrives in pieces, such as a child's output as it streams:
// each rule's pass (redact.ts) takes what the one before it passed on, so what comes out equals
// redact(whole, net) wherever the pieces were cut. The log hook never loads this file.
import { type Pass, redact, rules, SCAN } from "./redact.ts";

// `push` takes the next piece and returns what is final now; `end` returns the rest.
export function streamRedactor(net = true): { push(text: string): string; end(): string } {
  let start: string | undefined = ""; // the text so far, while redact() would still take it in one pass
  let passes: Pass[] = [];
  return {
    push(text: string) {
      if (start !== undefined) {
        start += text;
        if (start.length <= SCAN) return "";
        [text, start] = [start, undefined];
        passes = rules().filter((rule) => net || !rule.net).map((rule) => rule.pass());
      }
      return passes.reduce((done, pass) => pass.push(done), text);
    },
    end() {
      if (start !== undefined) return redact(start, net);
      return passes.reduce((done, pass) => pass.push(done) + pass.end(), "");
    },
  };
}
