// The status line's text, from the JSON Claude Code sends on stdin: `42% context | session 1a2b3c4d`.
// The share of the context window in use is orange from 40% and red from 70%; a missing field is left
// out. It reads stdin and prints, nothing else.
const ORANGE = "\x1b[38;5;208m";
const RED = "\x1b[31m";
const RESET = "\x1b[0m";

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const whole = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v);

export function line(data: unknown): string {
  const parts: string[] = [];
  const window = isObject(data) ? data.context_window : undefined;
  const usage = isObject(window) ? window.current_usage : undefined;
  const size = isObject(window) ? window.context_window_size : undefined;
  if (isObject(usage) && whole(size) && size > 0) {
    const used = ["input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"].reduce((sum, k) => sum + (whole(usage[k]) ? Number(usage[k]) : 0), 0);
    const pct = Math.floor((used * 100) / size);
    const color = pct >= 70 ? RED : pct >= 40 ? ORANGE : "";
    parts.push(`${color}${pct}% context${color ? RESET : ""}`);
  }
  const session = isObject(data) ? data.session_id : undefined;
  if (typeof session === "string" && session.trim()) parts.push(`session ${[...session].slice(0, 8).filter((c) => /^[\p{L}\p{N}-]$/u.test(c)).join("")}`);
  return parts.join(" | ");
}

if (import.meta.main) {
  let text = "";
  try {
    text = line(JSON.parse((await Bun.stdin.text()) || "null"));
  } catch {
    text = "";
  }
  if (text) process.stdout.write(text);
}
