// The rules of redact() for a text that arrives in pieces, such as a child's output as it streams:
// the windows are the ones redact() cuts from the whole text (its own `cut`), and a `check: after`
// hit or an open private key block carries from one window to the next, so what comes out equals
// redact(whole, net). The log hook never loads this file.
import { cut, rules, SCAN, type Window } from "./redact.ts";

// `push` takes the next piece and returns what is final now; `end` returns the rest.
export function streamRedactor(net = true): { push(text: string): string; end(): string } {
  const active = rules().filter((rule) => net || !rule.net);
  const state: Window = { after: active.map(() => false), open: active.map(() => false) };
  let held = "";
  const apply = (window: string) => active.reduce((done, rule, i) => rule.apply(done, state, i), window);
  const drain = (all: boolean) => {
    let out = "";
    // A window is final once more than SCAN characters follow its start: its cut cannot move.
    while (held.length > SCAN || (all && held)) {
      const end = cut(held, 0);
      out += apply(held.slice(0, end));
      held = held.slice(end);
    }
    return out;
  };
  return {
    push(text: string) {
      held += text;
      return drain(false);
    },
    end: () => drain(true),
  };
}
