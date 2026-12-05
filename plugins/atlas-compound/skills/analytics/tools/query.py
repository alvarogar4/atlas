"""Ask the session log, the eval runs and the feedback entries a question in SQL, with DuckDB.

    query.sh "SELECT agent, count(*) FROM sessions GROUP BY ALL"     a table (the default)
    query.sh --json "SELECT ..."        the rows as JSON             --csv: as CSV
    query.sh -                          the SQL comes from stdin
    query.sh --since 2030-01 "..."      read the log from that month on (a large log loads faster)
    query.sh --paths                    what is read: folders, files, machines (JSON)

Every call starts DuckDB in memory, loads the files that are there at that moment and throws the
database away: there is no database file to keep, so nothing to lock and nothing to rebuild when
another machine's files are copied in. Once the tables are loaded DuckDB is locked: the SQL
cannot read or write a file, load an extension, run a shell command or reach the network. The
SQL goes to DuckDB on its standard input, never as an argument. What a query writes is a private
work folder in the temp folder (the tables' rows, DuckDB's own home and temp files), removed when
it ends, and by the next query if a killed one left it: only a folder that holds the mark a query
writes in its own folder first. Nothing leaves this computer. The tables and views are described
in ../reference/schema.md.
"""
import sys

sys.dont_write_bytecode = True

import argparse
import json
import math
import os
import re
import shutil
import signal
import stat
import subprocess
import tempfile
from datetime import date
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1] / "setup" / "tools"))

import compound_config as cc

MONTH = re.compile(r"\d{4}-\d{2}\Z")
STAMP = re.compile(r"\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}(:?\d{2})?)?)?\Z")
READ_MAX = 8 * 1024 * 1024  # bytes read of a manifest or of one derived file; a larger one is skipped, and said so
ENTRY_MAX = 256 * 1024      # bytes read of a feedback entry
LOG_FILE = re.compile(r"[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}\.jsonl\Z")  # the names the hook gives a session's file (log_record.STEM)
WORK = "atlas-analytics-"   # the prefix of a query's work folder, followed by the pid that made it
MARK = ".atlas-analytics-work"  # the file a query writes first in its work folder: a stale folder is removed only with it
SKIPPED = {}                # input files left out of this query: reason → [count, one of them], said on stderr
INSTALL = "DuckDB is not installed. Install it: `brew install duckdb` on macOS, the installer from https://duckdb.org elsewhere."

# One log record, field by field (../reference/schema.md). The same list makes the empty table
# and tells DuckDB how to read the files, so a query never depends on which fields a log has.
EVENTS = (
    ("v", "INTEGER"), ("ts", "TIMESTAMPTZ"), ("machine", "VARCHAR"), ("agent", "VARCHAR"), ("session", "VARCHAR"),
    ("event", "VARCHAR"), ("cwd", "VARCHAR"), ("repo", "VARCHAR"), ("model", "VARCHAR"),
    ("source", "VARCHAR"), ("reason", "VARCHAR"), ("tokens_in", "BIGINT"), ("tokens_cached", "BIGINT"),
    ("tokens_out", "BIGINT"), ("cost_usd", "DOUBLE"), ("prompt_chars", "BIGINT"), ("command", "VARCHAR"),
    ("tool", "VARCHAR"), ("tool_class", "VARCHAR"), ("tool_use_id", "VARCHAR"), ("ok", "BOOLEAN"), ("exit", "BIGINT"),
    ("error", "VARCHAR"), ("interrupted", "BOOLEAN"), ("duration_ms", "BIGINT"), ("skill", "VARCHAR"),
    ("subagent_type", "VARCHAR"), ("sub_id", "VARCHAR"), ("sub_model", "VARCHAR"), ("sub_tokens", "BIGINT"),
    ("sub_tool_calls", "BIGINT"), ("sub_duration_ms", "BIGINT"), ("in_subagent", "BOOLEAN"), ("agent_id", "VARCHAR"),
    ("agent_type", "VARCHAR"), ("args", "JSON"),
    ("lookup", 'STRUCT(kind VARCHAR, tool VARCHAR, query VARCHAR, paths VARCHAR[], hits BIGINT, "exit" BIGINT)[]'),
    ("cut", "BOOLEAN"),
)

# The other tables: the columns each one always has. A file may carry more (a scorer's metrics, a
# new manifest field): each extra key becomes a column of its own, so it never breaks a query.
RUNS = (("run_id", "VARCHAR"), ("machine", "VARCHAR"), ("plugin", "VARCHAR"), ("suite", "VARCHAR"), ("scorer", "VARCHAR"),
        ("status", "VARCHAR"), ("complete", "BOOLEAN"), ("started", "TIMESTAMPTZ"), ("ended", "TIMESTAMPTZ"),
        ("loaded", "BOOLEAN"), ("versions", "JSON"), ("agents", "JSON"), ("place", "VARCHAR"), ("folder", "VARCHAR"))
TRIALS = (("run_id", "VARCHAR"), ("machine", "VARCHAR"), ("plugin", "VARCHAR"), ("suite", "VARCHAR"), ("agent", "VARCHAR"),
          ("model", "VARCHAR"), ("version", "VARCHAR"), ("case_id", "VARCHAR"), ("kind", "VARCHAR"), ("split", "VARCHAR"),
          ("rep", "BIGINT"), ("status", "VARCHAR"), ("secs", "DOUBLE"), ("passed", "BOOLEAN"), ("complete", "BOOLEAN"),
          ("loaded", "BOOLEAN"), ("folder", "VARCHAR"))
PAIRS = (("run_id", "VARCHAR"), ("machine", "VARCHAR"), ("plugin", "VARCHAR"), ("suite", "VARCHAR"), ("level", "VARCHAR"),
         ("agent", "VARCHAR"), ("case_id", "VARCHAR"), ("rep", "BIGINT"), ("a", "VARCHAR"), ("b", "VARCHAR"),
         ("winner", "VARCHAR"), ("complete", "BOOLEAN"), ("loaded", "BOOLEAN"), ("folder", "VARCHAR"))
FEEDBACK = (("id", "VARCHAR"), ("date", "DATE"), ("created", "TIMESTAMPTZ"), ("machine", "VARCHAR"), ("agent", "VARCHAR"),
            ("plugin", "VARCHAR"), ("repo", "VARCHAR"), ("category", "VARCHAR"), ("status", "VARCHAR"), ("title", "VARCHAR"), ("issue", "BIGINT"),
            ("issue_url", "VARCHAR"), ("pr", "VARCHAR"), ("applied", "TIMESTAMPTZ"), ("dismissed", "TIMESTAMPTZ"),
            ("reason", "VARCHAR"), ("session", "VARCHAR"), ("filename", "VARCHAR"))
SKILLS = (("plugin", "VARCHAR"), ("skill", "VARCHAR"))

# A shell command that prints a skill's SKILL.md: a reader, after an optional `cd <folder> &&`,
# with the file as one whole word of its own (quoted or not). A word is a quoted string or a run
# of characters that ends at a space, a quote, `;`, `&`, `|`, `<` or `>`, so a path inside a quoted
# `sed` script or after a pipe is never one. The skill's name is the first group.
WORD = r"""(?:'[^']*'|"[^"]*"|[^\s'";&|<>])+"""
SKILL_FILE = r"""['"]?(?:[^\s'";&|<>=-][^\s'";&|<>=]*/)?skills/([A-Za-z0-9][\w.-]*)/SKILL\.md['"]?(?:\s|[|;&<>]|$)"""
SHELL_READ = (r"^\s*(?:cd\s+" + WORD + r"\s*&&\s*)?(?:cat|bat|head|tail|nl|less|more|sed)(?:\s+" + WORD + r")*?\s+"
              + SKILL_FILE)
SED_SCRIPT = r"^\s*(?:cd\s+" + WORD + r"\s*&&\s*)?sed\s(?:.*\s)?(?:-[ef]|--file|--expression)(?:\s+|=)" + SKILL_FILE  # the file is sed's script, not its input

VIEWS = r"""
-- Events with `root`: the session an event belongs to. Grok gives a subagent a session of its
-- own (its id is the subagent's id): its events are folded into the session that started it,
-- and a subagent's subagent into that session's root, up to 16 levels.
CREATE VIEW events_rooted AS
WITH RECURSIVE parent AS (
  SELECT machine, agent, agent_id AS child, min(session) AS parent FROM events
  WHERE event = 'subagent_start' AND agent_id IS NOT NULL AND agent_id <> session
  GROUP BY machine, agent, agent_id
), walk(machine, agent, child, up, depth) AS (
  SELECT machine, agent, child, parent, 1 FROM parent
  UNION ALL
  SELECT w.machine, w.agent, w.child, p.parent, w.depth + 1
  FROM walk w JOIN parent p ON p.machine = w.machine AND p.agent = w.agent AND p.child = w.up
  WHERE w.depth < 16
), top AS (
  SELECT machine, agent, child, arg_max(up, depth) AS root FROM walk GROUP BY machine, agent, child
)
SELECT e.*, COALESCE(t.root, e.session) AS root
FROM events e
LEFT JOIN top t ON t.machine = e.machine AND t.agent = e.agent AND t.child = e.session;

CREATE VIEW tool_calls AS
SELECT ts, machine, agent, root AS session, repo, cwd, tool, tool_class, tool_use_id, ok, "exit", error,
       COALESCE(interrupted, false) AS interrupted, duration_ms, COALESCE(in_subagent, false) AS in_subagent,
       agent_id, agent_type, skill, subagent_type, model, args->>'command' AS command, args->>'path' AS path,
       args, lookup, COALESCE(cut, false) AS cut
FROM events_rooted WHERE event = 'tool';

CREATE VIEW prompts AS
SELECT ts, machine, agent, root AS session, repo, prompt_chars, command, COALESCE(in_subagent, false) AS in_subagent,
       agent_type, model
FROM events_rooted WHERE event = 'prompt';

CREATE VIEW sessions AS
SELECT machine, agent, root AS session,
       min(ts) AS started, max(ts) AS ended, epoch(max(ts) - min(ts)) AS seconds,
       arg_min(repo, ts) FILTER (WHERE repo IS NOT NULL) AS repo,
       arg_min(cwd, ts) FILTER (WHERE cwd IS NOT NULL) AS cwd,
       arg_max(model, ts) FILTER (WHERE model IS NOT NULL AND NOT sub AND event <> 'subagent_stop') AS model,
       arg_min(source, ts) FILTER (WHERE event = 'session_start' AND NOT sub) AS source,
       arg_max(reason, ts) FILTER (WHERE event = 'session_end' AND NOT sub) AS reason,
       count(*) FILTER (WHERE event = 'session_end' AND NOT sub) > 0 AS closed,
       count(*) FILTER (WHERE event = 'prompt' AND NOT sub) AS prompts,
       count(*) FILTER (WHERE event = 'tool') AS tool_calls,
       count(*) FILTER (WHERE event = 'tool' AND ok = false) AS failed_calls,
       count(*) FILTER (WHERE event = 'tool' AND sub) AS subagent_calls,
       count(*) FILTER (WHERE event = 'tool' AND tool_class = 'skill') AS skill_calls,
       count(*) FILTER (WHERE event = 'subagent_start') AS subagents,
       arg_max(tokens_in, ts) FILTER (WHERE event = 'session_end' AND NOT sub AND tokens_in IS NOT NULL) AS tokens_in,
       arg_max(tokens_cached, ts) FILTER (WHERE event = 'session_end' AND NOT sub AND tokens_cached IS NOT NULL) AS tokens_cached,
       arg_max(tokens_out, ts) FILTER (WHERE event = 'session_end' AND NOT sub AND tokens_out IS NOT NULL) AS tokens_out,
       arg_max(cost_usd, ts) FILTER (WHERE event = 'session_end' AND NOT sub AND cost_usd IS NOT NULL) AS cost_usd
FROM (SELECT *, COALESCE(in_subagent, false) AS sub FROM events_rooted)
GROUP BY machine, agent, root;

-- A skill load, however the harness did it: the Skill tool (Claude Code), a command the user
-- typed that names a plugin's skill, or a read of a skill's SKILL.md that did not fail (how Codex
-- and Grok load one): the read tool on it, or a shell command that prints it (`cat`, `sed`,
-- `head`...) with the file as one of its own words, after a `cd <folder> &&` too. A command that
-- only names the file (`ls`, `grep`, `echo`), a word inside a quoted `sed` script, a `sed -f`
-- script and a word after a pipe or a `;` are no load.
CREATE VIEW skill_loads AS
SELECT ts, machine, agent, session, repo, skill, CASE WHEN contains(skill, ':') THEN split_part(skill, ':', 1) END AS plugin,
       split_part(skill, ':', -1) AS name, how, in_subagent, agent_type
FROM (
  SELECT ts, machine, agent, session, repo, skill, 'tool' AS how, in_subagent, agent_type
  FROM tool_calls WHERE tool_class = 'skill' AND skill IS NOT NULL
  UNION ALL
  SELECT ts, machine, agent, session, repo, command, 'command', in_subagent, agent_type
  FROM prompts WHERE command IS NOT NULL
    AND (contains(command, ':') OR command IN (SELECT skill FROM plugin_skills))
  UNION ALL
  SELECT ts, machine, agent, session, repo, CASE WHEN tool_class = 'read'
           THEN regexp_extract(path, '/skills/([A-Za-z0-9][\w.-]*)/SKILL\.md$', 1) ELSE regexp_extract(command, {SHELL_READ}, 1) END,
         'read', in_subagent, agent_type
  FROM tool_calls WHERE ok IS DISTINCT FROM false AND (
    (tool_class = 'read' AND regexp_matches(path, '/skills/[A-Za-z0-9][\w.-]*/SKILL\.md$'))
    OR (tool_class = 'shell' AND regexp_matches(command, {SHELL_READ}) AND NOT regexp_matches(command, {SED_SCRIPT})))
);

-- One row per subagent: the launch (the agent tool's record, with what the harness reported
-- when it ended) joined to what the log saw of it (its start, its stop, its own tool calls).
CREATE VIEW agent_runs AS
WITH launch AS (SELECT * FROM events_rooted WHERE event = 'tool' AND tool_class = 'agent'),
     begun AS (SELECT machine, agent, root, agent_id, min(ts) AS ts, any_value(agent_type) AS agent_type
               FROM events_rooted WHERE event = 'subagent_start' AND agent_id IS NOT NULL GROUP BY ALL),
     ended AS (SELECT machine, agent, root, agent_id, max(ts) AS ts, any_value(model) AS model
               FROM events_rooted WHERE event = 'subagent_stop' AND agent_id IS NOT NULL GROUP BY ALL),
     inside AS (SELECT machine, agent, root, agent_id, count(*) AS calls, count(*) FILTER (WHERE ok = false) AS failed
                FROM events_rooted WHERE event = 'tool' AND in_subagent AND agent_id IS NOT NULL GROUP BY ALL),
     run AS (SELECT COALESCE(l.machine, b.machine) AS machine, COALESCE(l.agent, b.agent) AS agent,
                    COALESCE(l.root, b.root) AS session, COALESCE(l.sub_id, b.agent_id) AS agent_id,
                    COALESCE(l.subagent_type, b.agent_type) AS subagent_type, b.ts AS started, l.ts AS returned,
                    l.tool_use_id IS NOT NULL AS launched, l.repo, l.args, l.ok, l.duration_ms, l.sub_model, l.sub_tokens,
                    l.sub_tool_calls, l.sub_duration_ms
             FROM launch l FULL OUTER JOIN begun b
               ON b.machine = l.machine AND b.agent = l.agent AND b.root = l.root AND b.agent_id = l.sub_id)
SELECT COALESCE(r.started, r.returned) AS ts, r.machine, r.agent, r.session, r.repo, r.agent_id, r.subagent_type,
       r.args->>'description' AS description, CAST(r.args->>'prompt_chars' AS BIGINT) AS prompt_chars,
       COALESCE(CAST(r.args->>'background' AS BOOLEAN), false) AS background, r.launched, r.started, e.ts AS stopped,
       r.ok, r.duration_ms, COALESCE(r.sub_model, e.model) AS model, r.sub_tokens AS tokens,
       r.sub_tool_calls AS reported_tool_calls, r.sub_duration_ms AS reported_ms,
       COALESCE(i.calls, 0) AS tool_calls, COALESCE(i.failed, 0) AS failed_calls
FROM run r
LEFT JOIN ended e ON e.machine = r.machine AND e.agent = r.agent AND e.root = r.session AND e.agent_id = r.agent_id
LEFT JOIN inside i ON i.machine = r.machine AND i.agent = r.agent AND i.root = r.session AND i.agent_id = r.agent_id;

-- One row per search or read of the brain (the notes folder): the `lookup` lists, unnested.
CREATE VIEW lookups AS
SELECT ts, machine, agent, session, repo, tool AS via, tool_use_id, in_subagent, agent_type, n,
       item.kind AS kind, item.tool AS tool, item.query AS query, item.paths AS paths, item.hits AS hits, item."exit" AS "exit"
FROM (SELECT *, unnest(lookup) AS item, generate_subscripts(lookup, 1) AS n FROM tool_calls WHERE lookup IS NOT NULL);

CREATE VIEW eval_trials AS SELECT * FROM eval_trials_all WHERE complete AND loaded;
CREATE VIEW eval_pairs AS SELECT * FROM eval_pairs_all WHERE complete AND loaded;
""".replace("{SHELL_READ}", "'" + SHELL_READ.replace("'", "''") + "'").replace("{SED_SCRIPT}", "'" + SED_SCRIPT.replace("'", "''") + "'")


class Stop(Exception):
    """A problem to tell the user about, with the exit status."""

    def __init__(self, message: str, status: int = 2):
        super().__init__(message)
        self.status = status


def lit(text) -> str:
    """A SQL string literal."""
    return "'" + str(text).replace("'", "''") + "'"


def name(text) -> str:
    """A SQL identifier."""
    return '"' + str(text).replace('"', '""') + '"'


# --- what there is to read -----------------------------------------------------------------

def skip(path, reason: str) -> None:
    """Leave one input file out of this query, and say so at the end (one bad file never stops a query)."""
    SKIPPED.setdefault(reason, [0, str(path)])[0] += 1


def real_dir(path: Path) -> bool:
    """A folder that is not a link (a link could lead the query out of the tree it reads)."""
    try:
        return stat.S_ISDIR(os.lstat(path).st_mode)
    except OSError:
        return False


def log_files(logs: Path, since=None) -> list:
    """(machine, month, file name, bytes) for every session file of the log: regular files only,
    in machine and month folders that are not links, with the names the hook gives them."""
    found = []
    if not real_dir(logs):
        return found
    for machine in sorted(p for p in logs.iterdir() if cc.MACHINE.match(p.name) and real_dir(p)):
        for month in sorted(p for p in machine.iterdir() if MONTH.match(p.name) and real_dir(p)):
            if since is not None and month.name < since:
                continue
            for path in sorted(month.iterdir()):
                if not path.name.endswith(".jsonl"):
                    continue
                info = os.lstat(path)
                if not stat.S_ISREG(info.st_mode) or not LOG_FILE.match(path.name):
                    skip(path, "log file: a link, not a regular file, or not named the way the hook names one")
                    continue
                found.append((machine.name, month.name, path.name, info.st_size))
    return found


def sources() -> dict:
    """Every folder the tables are built from, whether it exists yet or not."""
    try:
        data = cc.data_dir(env=False, create=False)
        logs = cc.log_root(env=False)  # where the log hook writes: it reads the file only, and never a checkout's folder
        runs = cc.data_dir(create=False)  # where the eval writer puts runs of an unconfigured plugin: an exported value counts
        plugins = cc.plugins()
        repos = cc.repos()
        machine = cc.machine(env=False)  # as the log hook reads it: an ATLAS_MACHINE exported in a shell is not this machine's tag
    except cc.ConfigError as exc:
        raise Stop(f"The Atlas config cannot be used: {exc}") from exc
    evals = [dict(plugin=plugin, place="plugin", folder=cc.local_dir(source, "evals", create=False), depth=2)
             for plugin, (source, _) in sorted(plugins.items())]
    evals.append(dict(plugin=None, place="data", folder=runs / "evals", depth=3))  # runs of a plugin with no configured source
    # Entries about a checkout as a whole sit at its root, entries about a plugin beside its
    # source, in every checkout that lists it (the feedback tool may write to any of them). A
    # checkout that is one plugin is both: its folder is listed once, under the plugin.
    owners = {cc.local_dir(root, "feedback", create=False): None for root in repos}
    for root in repos:
        owners.update({cc.local_dir(source, "feedback", create=False): plugin for plugin, source in sorted(cc.catalog(root).items())})
    feedback = [dict(plugin=plugin, folder=folder) for folder, plugin in owners.items()]
    return dict(config=cc.config_path(), machine=machine, data=data, log_root=logs, logs=logs / "logs", evals=evals, feedback=feedback,
                plugins={plugin: source for plugin, (source, _) in sorted(plugins.items())})


def read_text(path: Path, root: Path, limit: int, what: str):
    """The text of a small input file, or None. Only a regular file that resolves inside `root`
    is opened, without following a link and without waiting on a named pipe; a file that is not
    one, cannot be read or is larger than `limit` is left out and counted."""
    try:
        if not os.path.realpath(path).startswith(os.path.realpath(root) + os.sep):
            skip(path, f"{what}: outside its folder (through a link)")
            return None
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | getattr(os, "O_CLOEXEC", 0))
    except OSError:
        skip(path, f"{what}: a link, or cannot be read")
        return None
    if not stat.S_ISREG(os.fstat(fd).st_mode):  # a folder or a pipe with the name of an input: checked before it is read
        os.close(fd)
        skip(path, f"{what}: not a regular file")
        return None
    with os.fdopen(fd, "rb") as f:
        try:
            raw = f.read(limit + 1)
        except OSError:
            skip(path, f"{what}: cannot be read")
            return None
    if len(raw) > limit:
        skip(path, f"{what}: over the size limit of {limit:,} bytes")
        return None
    return raw.decode("utf-8", "replace")


def sound(value) -> bool:
    """Whether a parsed value can be written out again as UTF-8 JSON: JSON can carry a lone
    surrogate (`"\\ud800"`), which no UTF-8 file can hold."""
    try:
        json.dumps(value, ensure_ascii=False).encode("utf-8")
    except (UnicodeEncodeError, RecursionError, ValueError):
        return False
    return True


UNSOUND = "text that cannot be written as UTF-8 (a lone surrogate)"
PARTIAL = "the run is left out of eval_trials and eval_pairs"


def json_lines(path: Path, root: Path, needed: bool) -> tuple:
    """(the objects of a JSON Lines file, whether all of it was read). A file that is missing,
    cannot be read or has a line that is not a JSON object is not whole, and said so (a missing
    one only when `needed`: a run still going has none yet). A blank line is no row."""
    if not os.path.lexists(path):
        if needed:
            skip(path, f"derived file of an eval run marked complete: missing, so {PARTIAL}")
        return [], False
    text = read_text(path, root, READ_MAX, "derived file of an eval run")
    if text is None:
        return [], False
    rows, bad = [], 0
    for line in text.splitlines():
        if not line.strip():
            continue
        try:
            row = json.loads(line)
        except (ValueError, RecursionError):
            row = None
        if isinstance(row, dict) and sound(row):
            rows.append(row)
        else:
            bad += 1
    if bad:
        skip(path, f"derived file of an eval run: a line that is not a JSON object, or {UNSOUND}, so {PARTIAL}")
    return rows, not bad


def eval_rows(places: list):
    """(runs, trials, pairs) as rows, and per place what was found. A run is a folder with a
    manifest.json that parses; its trials and pairs carry the run's `complete` flag, and `loaded`:
    whether both derived files were there and read whole. Whose run it is (its machine and run
    id) comes from its folder, whatever a file says."""
    runs, trials, pairs = [], [], []
    for place in places:
        place.update(runs=0, complete=0, unreadable=0, not_loaded=0)
        if not place["folder"].is_dir():
            continue
        for path in sorted(place["folder"].glob("/".join(["*"] * place["depth"]) + "/manifest.json")):
            text = read_text(path, place["folder"], READ_MAX, "eval manifest")
            try:
                manifest = json.loads(text) if text is not None else None
            except (ValueError, RecursionError):
                manifest = []
            if isinstance(manifest, dict) and not sound(manifest):
                skip(path, f"eval manifest: {UNSOUND}")
                manifest = None
            if not isinstance(manifest, dict):
                if manifest is not None:
                    skip(path, "eval manifest: not a JSON object")
                place["unreadable"] += 1
                continue
            folder = path.parent
            complete = manifest.get("complete") is True
            derived = {file: json_lines(folder / "derived" / file, place["folder"], complete) for file in ("trials.jsonl", "pairs.jsonl")}
            loaded = all(whole for _, whole in derived.values())
            owner = dict(run_id=folder.name, machine=folder.parent.name)
            manifest.update(owner, complete=complete, loaded=loaded, place=place["place"], folder=str(folder))
            manifest.setdefault("plugin", place["plugin"] or folder.parent.parent.name)
            runs.append(manifest)
            place["runs"] += 1
            place["complete"] += complete
            place["not_loaded"] += not loaded
            models = manifest.get("agents") if isinstance(manifest.get("agents"), dict) else {}
            for rows, file in ((trials, "trials.jsonl"), (pairs, "pairs.jsonl")):
                for row in derived[file][0]:
                    for key in ("plugin", "suite"):
                        row.setdefault(key, manifest.get(key))
                    row.update(owner, complete=complete, loaded=loaded, folder=str(folder))
                    row.setdefault("case_id", row.get("case"))  # `case` is a word of SQL: the same value under a name that needs no quotes
                    if file == "trials.jsonl" and row.get("model") is None:  # the model the agent's CLI reported for the run
                        agent = models.get(row.get("agent")) if isinstance(row.get("agent"), str) else None
                        row["model"] = (agent.get("model_id") or agent.get("model")) if isinstance(agent, dict) else None
                    rows.append(row)
    return runs, trials, pairs


def front_matter(text: str) -> dict:
    """The `key: value` lines between the first two `---` lines of an entry. Tolerant: a line
    that is not one is skipped, a quoted value loses its quotes."""
    block = re.match(r"﻿?---[ \t]*\r?\n(.*?)\r?\n---[ \t]*(?:\r?\n|\Z)", text, re.S)
    meta = {}
    for line in (block.group(1) if block else "").splitlines():
        key, colon, value = line.partition(":")
        if not colon or not re.fullmatch(r"[A-Za-z_][\w-]*", key.strip()):
            continue
        value = value.strip()
        if value[:1] == '"':
            try:
                value = json.loads(value)
            except ValueError:
                value = value.strip('"')
        elif len(value) > 1 and value[0] == value[-1] == "'":
            value = value[1:-1]
        meta[key.strip()] = value if isinstance(value, str) else str(value)
    return meta


# The session line of an entry's private part, as the feedback tool reads it; the issue text
# that follows the marker is not the entry's own record.
SESSION = re.compile(r"(?im)^[\s>*-]*session id[*\s]*:[*\s]*`?([A-Za-z0-9][\w.:-]{5,127})`?\s*$")
AGENT = re.compile(r"(?im)^[\s>*-]*agent[*\s]*:[*\s]*(.+?)\s*$")  # `- Agent: Claude Code`: the harness, as the log names it
ISSUE_PART = "<!-- issue-body:begin -->"
RENAMED = {"wrong-approach": "wrong-pattern", "skipped-step": "missing-check"}  # older category names, as the feedback tool maps them


def harness(line) -> str:
    """claude, codex or grok from an entry's `Agent:` line, when it names one of them only."""
    named = [agent for agent in ("claude", "codex", "grok") if line and agent in line.lower()]
    return named[0] if len(named) == 1 else None


def issue_number(meta: dict):
    """The issue's number: `issue_number`, else the `/issues/<n>` part of an older entry's `issue`
    address, or an `issue` that is a number."""
    if meta.get("issue_number"):
        found = re.search(r"\d{1,18}", meta["issue_number"])
    elif "://" in (meta.get("issue") or ""):
        found = re.search(r"/issues/(\d{1,18})(?![\d])", meta["issue"])
    else:
        found = re.fullmatch(r"\s*#?(\d{1,18})\s*", meta.get("issue") or "")
    return int(found.group(found.lastindex or 0)) if found else None


def feedback_rows(places: list) -> list:
    """One row per feedback entry: <source>/.local/feedback/<machine>/<file>.md, read from its
    frontmatter. The fields this depends on are listed in ../reference/schema.md."""
    rows = []
    for place in places:
        place["entries"] = 0
        if not place["folder"].is_dir():
            continue
        for path in sorted(place["folder"].glob("*/*.md")):
            text = read_text(path, place["folder"], ENTRY_MAX, "feedback entry")
            if text is None:
                continue
            meta = front_matter(text)
            ident = meta.get("id") or ""
            # <date>-<words of the title>-<id>: the id is not part of the title, when it is this entry's id
            stem = path.stem[:-len(ident) - 1] if ident and path.stem.endswith("-" + ident) else path.stem
            day = next((m.group(0) for m in (re.match(r"\d{4}-\d{2}-\d{2}", v or "") for v in (
                meta.get("date"), meta.get("created"), path.name)) if m), None)
            private = text.split(ISSUE_PART, 1)[0]
            session, agent = SESSION.search(private), AGENT.search(private)
            session = session.group(1) if session and session.group(1).lower() not in ("not known", "unknown") else None
            row = dict(
                id=ident or None, date=day, created=meta.get("created") or None, machine=path.parent.name,
                agent=harness(agent.group(1) if agent else None), plugin=meta.get("plugin") or place["plugin"],
                repo=meta.get("repo") or None, category=RENAMED.get(meta.get("category"), meta.get("category") or None), status=meta.get("status") or None,
                title=meta.get("title") or stem, issue=issue_number(meta),
                issue_url=meta.get("issue_url") or (meta.get("issue") if "://" in (meta.get("issue") or "") else None),
                pr=meta.get("pr") or None, applied=meta.get("applied") or None, dismissed=meta.get("dismissed") or None,
                reason=meta.get("reason") or None, session=session, filename=str(path))
            if not sound(row):
                skip(path, f"feedback entry: {UNSOUND}")
                continue
            rows.append(row)
            place["entries"] += 1
    return rows


def skill_rows(plugins: dict) -> list:
    return [dict(plugin=plugin, skill=path.parent.name) for plugin, source in plugins.items()
            for path in sorted(source.glob("skills/*/SKILL.md"))]


# --- rows to tables ------------------------------------------------------------------------

def number(value) -> bool:
    """A finite number that fits a double (a bool is not one; a 400-digit integer is not either)."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return False
    try:
        return math.isfinite(float(value))
    except OverflowError:
        return False


def moment(value) -> bool:
    """A date, or a date and a time, that exists on the calendar (no 30 February, no hour 25)."""
    m = STAMP.match(value) if isinstance(value, str) else None
    if not m:
        return False
    try:
        date.fromisoformat(value[:10])
    except ValueError:
        return False
    clock = re.match(r".{11}(\d{2}):(\d{2})(?::(\d{2}))?", value)
    return not clock or (int(clock.group(1)) < 24 and int(clock.group(2)) < 60 and int(clock.group(3) or 0) < 60)


def fits(value, kind: str):
    """`value` when DuckDB can read it as `kind`, else None (one odd value must not stop a load)."""
    if kind == "JSON":
        return value
    if kind == "BOOLEAN":
        return value if isinstance(value, bool) else None
    if kind == "BIGINT":
        return value if isinstance(value, int) and not isinstance(value, bool) and abs(value) < 2 ** 63 else None
    if kind == "DOUBLE":
        return value if number(value) else None
    if kind in ("TIMESTAMPTZ", "DATE"):
        return value if moment(value) else None
    return value if isinstance(value, str) else None


def extra_kind(values: list) -> str:
    """The column type for a key that is not in a table's fixed columns, from the values it has."""
    if not values or all(isinstance(v, str) for v in values):
        return "VARCHAR"
    if all(isinstance(v, bool) for v in values):
        return "BOOLEAN"
    if all(isinstance(v, int) and not isinstance(v, bool) and abs(v) < 2 ** 63 for v in values):
        return "BIGINT"
    if all(number(v) for v in values):
        return "DOUBLE"
    return "JSON"  # lists, maps, and values that disagree


def clean(value):
    """A value json.dumps writes as valid JSON (no NaN, no Infinity)."""
    if isinstance(value, float) and not math.isfinite(value):
        return None
    if isinstance(value, dict):
        return {str(k): clean(v) for k, v in value.items()}
    if isinstance(value, list):
        return [clean(v) for v in value]
    return value


def table(title: str, fixed: tuple, rows: list, work: Path, extras: bool = True) -> str:
    """The SQL that makes table `title` from `rows`: the fixed columns, typed, then one column
    per other key. No rows: the fixed columns, empty."""
    columns = dict(fixed)
    if extras:
        # DuckDB folds the case of a column's name: a key whose folded name is taken is skipped, and
        # so is an empty or unprintable one. One odd key in a result file would break every query.
        taken = {c.casefold() for c in columns}
        for key in sorted({key for row in rows for key in row if isinstance(key, str) and 0 < len(key) <= 64 and key.isprintable()}):
            if key.casefold() not in taken:
                taken.add(key.casefold())
                columns[key] = extra_kind([row[key] for row in rows if row.get(key) is not None])
    if not rows:
        return f"CREATE TABLE {title} ({', '.join(f'{name(c)} {kind}' for c, kind in columns.items())});\n"
    path = work / f"{title}.jsonl"
    with open(path, "w", encoding="utf-8") as f:
        for row in rows:
            f.write(json.dumps({c: clean(fits(row.get(c), kind)) for c, kind in columns.items()}, ensure_ascii=False) + "\n")
    spec = ", ".join(f"{lit(c)}: {lit(kind)}" for c, kind in columns.items())
    return (f"CREATE TABLE {title} AS SELECT * FROM read_json({lit(path)}, format='newline_delimited', "
            f"columns={{{spec}}});\n")


def events_table(found: dict, since, work: Path) -> str:
    """The SQL that loads the log. DuckDB reads the files itself, each one named, through a link in
    the work folder: a name is a glob to DuckDB, and the data folder's own path may hold a `[` or
    a `*`. A record's machine is the folder it sits in, whatever its `machine` field says."""
    sql = f"CREATE TABLE events ({', '.join(f'{name(c)} {kind}' for c, kind in EVENTS)}, filename VARCHAR);\n"
    files = log_files(found["logs"], since)
    if not files:
        return sql
    link = work / "log"
    link.symlink_to(found["logs"], target_is_directory=True)
    names = ", ".join(lit(f"{link}/{machine}/{month}/{file}") for machine, month, file, _ in files)
    spec = ", ".join(f"{lit(c)}: {lit(kind)}" for c, kind in EVENTS)
    real = f"{lit(found['logs'])} || substr(filename, {len(str(link)) + 1})"
    return sql + (f"INSERT INTO events BY NAME SELECT * EXCLUDE (filename, machine), split_part(filename, '/', -3) AS machine, "
                  f"{real} AS filename FROM read_json([{names}], "
                  f"format='newline_delimited', columns={{{spec}}}, ignore_errors=true, filename=true) "
                  f"WHERE v IS NOT NULL AND ts IS NOT NULL AND event IS NOT NULL;\n")


def init_sql(found: dict, since, work: Path) -> str:
    """Everything DuckDB runs before the user's SQL: load the tables, define the views, then
    close the doors (no file, no extension, no network, no shell command, and no way to change
    that back: `.safe_mode` also locks the configuration)."""
    runs, trials, pairs = eval_rows(found["evals"])
    return "".join([
        "SET autoinstall_known_extensions=false;\nSET autoload_known_extensions=false;\n",
        f"SET temp_directory={lit(work / 'tmp')};\n",
        events_table(found, since, work),
        table("eval_runs", RUNS, runs, work),
        table("eval_trials_all", TRIALS, trials, work),
        table("eval_pairs_all", PAIRS, pairs, work),
        table("feedback", FEEDBACK, feedback_rows(found["feedback"]), work, extras=False),
        table("plugin_skills", SKILLS, skill_rows(found["plugins"]), work, extras=False),
        VIEWS,
        "SET enable_external_access=false;\n.safe_mode\n",
    ])


# --- running DuckDB ------------------------------------------------------------------------

def duckdb_path() -> str:
    found = shutil.which("duckdb")
    if not found:
        raise Stop(INSTALL, 3)
    return found


def child_env(work: Path) -> dict:
    """What DuckDB gets of the environment: enough to find its way and to show times in the
    user's zone. Its home and its temp folder are the query's own work folder, so whatever DuckDB
    keeps for itself goes where the query cleans up."""
    keep = ("PATH", "TZ", "LANG", "LC_ALL", "LC_CTYPE", "TERM")
    return dict({key: os.environ[key] for key in keep if key in os.environ}, HOME=str(work), TMPDIR=str(work / "tmp"))


def quiet(stderr: str) -> str:
    """DuckDB's messages without the lines it adds about itself (the init file it loaded, a hint
    about its own options) and without color codes."""
    lines = [re.sub(r"\x1b\[[0-9;]*m", "", line) for line in stderr.splitlines()]
    return "\n".join(line for line in lines if line.strip() and not line.startswith(("-- Loading resources from", "hint: ")))


def make_work(temp: Path) -> Path:
    """A query's private work folder in the temp folder, with its mark written first."""
    work = Path(tempfile.mkdtemp(prefix=f"{WORK}{os.getpid()}-", dir=temp))
    os.close(os.open(work / MARK, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600))
    return work


def sweep(temp: Path) -> None:
    """Remove the work folders that earlier queries left behind when they were killed: this
    user's, in the temp folder, named after a process that is no longer running, and holding the
    mark a query writes in its own folder (a regular file of this user's). A folder that only has
    the name is never removed."""
    for folder in temp.glob(WORK + "*"):
        pid = re.match(re.escape(WORK) + r"(\d+)-", folder.name)
        try:
            info = os.lstat(folder)
            if not pid or not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or int(pid.group(1)) == os.getpid():
                continue
            mark = os.lstat(folder / MARK)
            if not stat.S_ISREG(mark.st_mode) or mark.st_uid != os.getuid():
                continue
            os.kill(int(pid.group(1)), 0)
        except ProcessLookupError:
            shutil.rmtree(folder, ignore_errors=True)
        except (OSError, ValueError):
            continue


def ended(signum, frame):
    """A signal that ends the query ends it through the cleanup."""
    raise SystemExit(128 + signum)


def run(sql: str, output: str, since) -> int:
    found = sources()
    binary = duckdb_path()
    temp = Path(tempfile.gettempdir())
    sweep(temp)
    for signum in (signal.SIGTERM, signal.SIGHUP):
        signal.signal(signum, ended)
    work = make_work(temp)
    try:
        if re.search(r"[*?\[]", str(work)):
            raise Stop(f"The temp folder {work} has a `*`, a `?` or a `[` in its path: set TMPDIR to another folder.")
        (work / "tmp").mkdir(mode=0o700)
        init = work / "init.sql"
        init.write_text(init_sql(found, since, work), encoding="utf-8")
        # The SQL goes on stdin: as an argument, SQL that looks like an option would be read as one.
        done = subprocess.run([binary, "-init", str(init), f"-{output}", "-bail", ":memory:"], input=sql, env=child_env(work),
                              cwd=work, capture_output=True, encoding="utf-8", errors="replace")
        sys.stdout.write(done.stdout)
        errors = quiet(done.stderr)
        if errors:
            print(errors, file=sys.stderr)
        return done.returncode
    finally:
        shutil.rmtree(work, ignore_errors=True)
        report_skipped()


def report_skipped() -> None:
    """One line on stderr per kind of input file this query left out, with one of them."""
    for reason, (count, example) in sorted(SKIPPED.items()):
        print(f"query.sh: left out {count} file(s), {reason}. One of them: {example}", file=sys.stderr)


def paths() -> dict:
    """What a query would read, for the user to check: nothing is loaded."""
    found = sources()
    files = log_files(found["logs"])
    eval_rows(found["evals"])
    feedback_rows(found["feedback"])
    machines = {}
    for machine, month, _, size in files:
        entry = machines.setdefault(machine, dict(months=[], files=0, bytes=0))
        if month not in entry["months"]:
            entry["months"].append(month)
        entry["files"] += 1
        entry["bytes"] += size
    return dict(
        config=str(found["config"]), machine=found["machine"], duckdb=shutil.which("duckdb"), data_dir=str(found["data"]),
        log=dict(folder=str(found["logs"]), files=sum(m["files"] for m in machines.values()),
                 bytes=sum(m["bytes"] for m in machines.values()), machines=machines),
        evals=[dict(plugin=p["plugin"], place=p["place"], folder=str(p["folder"]), runs=p["runs"], complete=p["complete"],
                    not_loaded=p["not_loaded"], unreadable=p["unreadable"]) for p in found["evals"]],
        feedback=[dict(plugin=p["plugin"], folder=str(p["folder"]), entries=p["entries"]) for p in found["feedback"]],
        plugins={plugin: str(source) for plugin, source in found["plugins"].items()},
        skipped=[dict(reason=reason, count=count, example=example) for reason, (count, example) in sorted(SKIPPED.items())])


def main(argv: list) -> int:
    p = argparse.ArgumentParser(prog="query.sh", description=__doc__.split("\n\n")[0], add_help=True)
    p.add_argument("sql", nargs="?", help="the SQL to run; - reads it from stdin")
    shape = p.add_mutually_exclusive_group()
    shape.add_argument("--table", dest="output", action="store_const", const="markdown", help="a Markdown table (the default)")
    shape.add_argument("--json", dest="output", action="store_const", const="json", help="the rows as JSON")
    shape.add_argument("--csv", dest="output", action="store_const", const="csv", help="the rows as CSV")
    p.add_argument("--since", metavar="YYYY-MM", help="read the log from this month on")
    p.add_argument("--paths", action="store_true", help="print what is read, as JSON, and stop")
    args = p.parse_args(argv)
    if args.since and not MONTH.match(args.since):
        raise Stop("--since takes a month: YYYY-MM")
    if args.paths:
        print(json.dumps(paths(), indent=2))
        return 0
    sql = sys.stdin.read() if args.sql == "-" else args.sql
    if not sql or not sql.strip():
        raise Stop("No SQL given. Example: query.sh \"SELECT agent, count(*) AS sessions FROM sessions GROUP BY ALL\"")
    # A line that starts with a dot is a command of the DuckDB shell, not SQL: `.sh` runs a
    # program, `.output` writes a file. Only SQL goes through. (DuckDB is in safe mode as well.)
    if re.search(r"(?m)^\s*\.", sql) or "\0" in sql:
        raise Stop("A line of the SQL starts with a dot: DuckDB shell commands are not run here, only SQL.")
    return run(sql, args.output or "markdown", args.since)


if __name__ == "__main__":
    for stream in (sys.stdin, sys.stdout, sys.stderr):  # DuckDB writes UTF-8; the locale may say otherwise
        stream.reconfigure(encoding="utf-8", errors="replace")
    try:
        sys.exit(main(sys.argv[1:]))
    except Stop as exc:
        print(exc, file=sys.stderr)
        sys.exit(exc.status)
