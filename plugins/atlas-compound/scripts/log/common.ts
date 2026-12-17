// Small helpers the session log's files share.
import { lstatSync, type Stats, statSync } from "node:fs";

// The header a harness puts before a command's output when it reports the exit status in text.
const HEADER_EXIT = /(?:Exit code|Process exited with code)[: ]+(\d{1,9})\b/;

export function home(): string {
  return process.env.HOME || "/";
}

export function expandUser(path: string): string {
  return path === "~" || path.startsWith("~/") ? home() + path.slice(1) : path;
}

// A file's details, or undefined when they cannot be read for any reason.
export function statOf(path: string, link = false): Stats | undefined {
  try {
    return (link ? lstatSync : statSync)(path, { throwIfNoEntry: false });
  } catch {
    return undefined;
  }
}

// The words of a command joined as a shell reads them, each quoted when it needs it.
export function shellJoin(words: unknown[]): string {
  return words.map((w) => {
    const s = String(w);
    return !s ? "''" : /[^\w@%+=:,./-]/.test(s) ? `'${s.replaceAll("'", `'"'"'`)}'` : s;
  }).join(" ");
}

// The exit status in the header a harness writes before a command's output (Codex: `Exit code: 0`,
// `Wall time: ...`, `Output:`). Only that header is read: the command's own output can say anything.
export function headerExit(response: string): number | undefined {
  const start = response.slice(0, 400);
  const at = start.indexOf("\nOutput:");
  const found = at < 0 ? null : HEADER_EXIT.exec(start.slice(0, at));
  return found ? Number(found[1]) : undefined;
}

// Lines of a text; a final line break ends a line, it does not start one.
export const lineCount = (text: string) => (text ? text.split(/\r\n|\r|\n/).length - (/[\r\n]$/.test(text) ? 1 : 0) : 0);
