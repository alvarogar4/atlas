"""Missed newer notes: rerun the brain searches the log holds through QMD, and flag a newer note on
the same topic that the session never read.

    sh ../../setup/tools/python.sh newer.py [--days 7] [--max-queries 20] [--delay 1]

It reads this machine's rows of the `lookups` view (through query.py, so with DuckDB), newest
period only. For each search, at most --max-queries of them and --delay seconds apart, it runs
QMD's read-only `query` (a QMD query) or `search` (a grep or Obsidian search of plain words), top
10, from the brain folder. A flag means: the session read a note from those results, and a newer
note on the same topic (ranked above a note the session read, or in the same folder as one) was
never read in that session. A note's date is its front matter's `updated`, `modified` or
`created`, else the file's modification time.

It needs ATLAS_QMD_CMD (an absolute path) and ATLAS_BRAIN_PATH in the Atlas config. It writes
nothing itself; QMD answers the searches as it does for the agent, with its own config.
"""
import sys

sys.dont_write_bytecode = True

import argparse
import datetime as dt
import json
import os
import re
import subprocess
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1] / "setup" / "tools"))

import compound_config as cc

SEARCH = ("qmd_query", "qmd_search", "grep", "obsidian")


class Qmd:
    """Read-only QMD calls, run from the brain folder."""

    def __init__(self, cmd: str, brain: str, delay: float):
        self.cmd, self.brain, self.delay, self.roots = cmd, os.path.realpath(brain), delay, {}

    def out(self, args: list) -> str:
        done = subprocess.run([self.cmd, *args], cwd=self.brain, stdin=subprocess.DEVNULL, capture_output=True,
                              text=True, timeout=120, check=False)
        return done.stdout if done.returncode == 0 else ""

    def to_rel(self, uri: str):
        """qmd://<collection>/<path> → a path relative to the brain, or None outside it."""
        m = re.match(r"qmd://([^/]+)/(.+)", uri)
        if not m:
            return uri
        name, rest = m.groups()
        if name not in self.roots:
            found = re.search(r"^\s*Path:\s*(.+)$", self.out(["collection", "show", name]), re.M)
            self.roots[name] = os.path.realpath(found.group(1).strip()) if found else None
        root = self.roots[name]
        full = os.path.join(root, rest) if root else ""
        return os.path.relpath(full, self.brain) if full.startswith(self.brain + os.sep) else None

    def top(self, kind: str, query: str) -> list:
        time.sleep(self.delay)
        sub = "query" if kind == "qmd_query" else "search"
        args = [sub, "-n", "10", "--format", "files"] + (["--no-rerank"] if sub == "query" else []) + ["--", query]  # a query that starts with `-` is no option
        found = [re.search(r"(qmd://[^,\s]+)", line) for line in self.out(args).splitlines()]
        return [rel for rel in (self.to_rel(m.group(1)) for m in found if m) if rel]


def note_date(brain: str, rel: str) -> str:
    path = os.path.join(brain, rel)
    try:
        with open(path, encoding="utf-8", errors="replace") as f:
            head = [next(f, "") for _ in range(40)]
        if head[0].strip() == "---":
            for key in ("updated", "modified", "created"):
                for line in head[1:]:
                    if line.strip() == "---":
                        break
                    m = re.match(rf"{key}:\s*['\"]?(\d{{4}}-\d{{2}}-\d{{2}}(?:[ T]\d{{2}}:\d{{2}})?)", line)
                    if m:
                        return m.group(1).replace("T", " ")
        return dt.datetime.fromtimestamp(os.path.getmtime(path)).strftime("%Y-%m-%d %H:%M")
    except OSError:
        return ""


def plain_words(pattern: str) -> bool:
    """A grep pattern QMD's keyword search can stand in for: words, no regex syntax."""
    return bool(re.fullmatch(r"[\w\s.'\-]+", pattern)) and not re.search(r"\\|\.\*", pattern)


def missed_newer(sessions: dict, qmd: Qmd, brain: str, max_queries: int) -> tuple:
    flags, checked = [], 0
    for (agent, _), rows in sessions.items():
        for i, row in enumerate(rows):
            query = row.get("query") or ""
            if row["kind"] not in SEARCH or not query or (row["kind"] != "qmd_query" and not plain_words(query)):
                continue
            if checked >= max_queries:
                return flags, checked
            read_after = {qmd.to_rel(p) or p for later in rows[i + 1:] if later["kind"] == "read" for p in later.get("paths") or []}
            read_after = {p if p.endswith(".md") else p + ".md" for p in read_after if p}
            checked += 1
            top = qmd.top(row["kind"], query)
            hit = [p for p in top if p in read_after]
            if not hit:
                continue
            dates = {p: note_date(brain, p) for p in top}
            newest_read, last_hit = max(dates[p] for p in hit), max(top.index(p) for p in hit)
            folders = {os.path.dirname(p) for p in hit}
            for rank, p in enumerate(top):
                near = rank < last_hit or os.path.dirname(p) in folders  # same topic
                if near and p not in read_after and dates[p] > newest_read:
                    flags.append((row["ts"][:16], agent, query.replace("\n", " / ")[:80], ", ".join(hit), newest_read, p, dates[p]))
    return flags, checked


def lookups(days: int, machines: list) -> list:
    """This machine's lookups of the last `days` days, in order, through query.py. The days are
    this computer's: the start is its local midnight, and query.py reads the log folders that
    moment falls in (they are named in UTC)."""
    since = dt.datetime.combine(dt.date.today() - dt.timedelta(days=days - 1), dt.time()).astimezone()
    tags = ", ".join(f"'{m}'" for m in machines)  # tags are letters, digits, - and _ only (cc.MACHINE)
    sql = (f"SELECT agent, session, CAST(ts AS VARCHAR) AS ts, kind, query, paths FROM lookups "
           f"WHERE machine IN ({tags}) AND ts >= CAST('{since.isoformat()}' AS TIMESTAMPTZ) "
           f"ORDER BY agent, session, ts, tool_use_id, n")
    done = subprocess.run([sys.executable, "-I", str(HERE / "query.py"), "--json", "--since", since.strftime("%Y-%m"), sql],
                          capture_output=True, text=True, encoding="utf-8", timeout=600)
    if done.returncode:
        sys.stderr.write(done.stderr)
        sys.exit(done.returncode)
    return json.loads(done.stdout) if done.stdout.strip() else []


def main(argv: list) -> int:
    p = argparse.ArgumentParser(prog="newer.py", description=__doc__.split("\n\n")[0])
    p.add_argument("--days", type=int, default=7, help="days back, today included (default 7)")
    p.add_argument("--max-queries", type=int, default=20)
    p.add_argument("--delay", type=float, default=1.0, help="seconds between QMD calls")
    a = p.parse_args(argv)
    try:
        qmd, brain, machines = cc.read_key("ATLAS_QMD_CMD") or "", cc.read_key("ATLAS_BRAIN_PATH") or "", cc.own_machines()
    except cc.ConfigError as exc:
        print(exc, file=sys.stderr)
        return 1
    brain = os.path.expanduser(brain)
    if not (qmd.startswith("/") and os.access(qmd, os.X_OK) and os.path.isdir(brain)):
        print("This needs ATLAS_QMD_CMD (an absolute path) and ATLAS_BRAIN_PATH in the Atlas config", file=sys.stderr)
        return 1
    sessions = {}
    for row in lookups(max(a.days, 1), machines):
        sessions.setdefault((row["agent"], row["session"]), []).append(row)
    flags, checked = missed_newer(sessions, Qmd(qmd, brain, a.delay), os.path.realpath(brain), a.max_queries)
    print(f"## Missed newer notes ({len(flags)} in {checked} queries rechecked)\n")
    if flags:
        print("| When | Agent | Query | Read | Read date | Newer note not read | Its date |\n| --- | --- | --- | --- | --- | --- | --- |")
        for flag in flags:
            print("| " + " | ".join(str(x).replace("|", "/") for x in flag) + " |")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
