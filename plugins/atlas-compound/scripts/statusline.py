"""The status line's text, from the JSON Claude Code sends on stdin: `42% context | session 1a2b3c4d`.

The share of the context window in use is orange from 40% and red from 70%. A field that is
missing is left out. Standard library only; it reads stdin and prints, nothing else.
"""
import json
import sys

ORANGE, RED, RESET = "\033[38;5;208m", "\033[31m", "\033[0m"


def line(data) -> str:
    parts = []
    window = data.get("context_window") if isinstance(data, dict) else None
    usage = window.get("current_usage") if isinstance(window, dict) else None
    size = window.get("context_window_size") if isinstance(window, dict) else None
    if isinstance(usage, dict) and isinstance(size, int) and size > 0:
        used = sum(v for k in ("input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens")
                   if isinstance(v := usage.get(k), int))
        pct = used * 100 // size
        color = RED if pct >= 70 else ORANGE if pct >= 40 else ""
        parts.append(f"{color}{pct}% context{RESET if color else ''}")
    session = data.get("session_id") if isinstance(data, dict) else None
    if isinstance(session, str) and session.strip():
        parts.append(f"session {''.join(c for c in session[:8] if c.isalnum() or c == '-')}")
    return " | ".join(parts)


if __name__ == "__main__":
    try:
        text = line(json.loads(sys.stdin.read() or "null"))
    except (ValueError, UnicodeDecodeError):
        text = ""
    if text:
        sys.stdout.write(text)
