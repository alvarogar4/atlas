// The rules of redact() for a text that arrives in pieces, such as a child's output as it streams:
// each rule's pass (redact.ts) takes what the one before it passed on. The log hook never loads this
// file.
import { rules } from "./redact.ts";

// `push` takes the next piece and returns what is final now; `end` returns the rest.
export function streamRedactor(net = true): { push(text: string): string; end(): string } {
  const passes = rules().filter((rule) => net || !rule.net).map((rule) => rule.pass());
  return {
    push: (text: string) => passes.reduce((done, pass) => pass.push(done), text),
    end: () => passes.reduce((done, pass) => pass.push(done) + pass.end(), ""),
  };
}
