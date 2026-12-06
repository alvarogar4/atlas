"""Ask the session log, the eval runs and the feedback entries a question in SQL, with DuckDB.

    query.sh "SELECT agent, count(*) FROM sessions GROUP BY ALL"     a table (the default)
    query.sh --json "SELECT ..."        the rows as JSON             --csv: as CSV
    query.sh -                          the SQL comes from stdin
    query.sh --since 2030-01 "..."      read the log from that month on (a large log loads faster)
    query.sh --paths                    what is read: folders, files, machines, view files (JSON)
    query.sh --no-views "..."           load no view file of a plugin or of your own
    query.sh --timeout 600 "..."        stop DuckDB after that many seconds (default 300)

Every call starts DuckDB in memory, loads the files that are there at that moment and throws the
database away: there is no database file to keep, so nothing to lock and nothing to rebuild when
another machine's files are copied in. Once the tables are loaded DuckDB is locked: the SQL
cannot read or write a file, load an extension, run a shell command or reach the network. The
SQL goes to DuckDB on its standard input, never as an argument. What a query writes is a private
work folder in the temp folder (the tables' rows, DuckDB's own home and temp files), removed when
it ends, and by the next query if a killed one left it: only a folder that holds the mark a query
writes in its own folder first. DuckDB runs in a process group of its own, killed when the query
ends, however it ends, and after --timeout seconds. Nothing leaves this computer. The tables and
views are described in ../reference/schema.md, and so are the views a plugin or you can add,
loaded after the lock.
"""
import sys

sys.dont_write_bytecode = True

import argparse
import json
import math
import os
import re
import secrets
import shutil
import signal
import stat
import subprocess
import tempfile
from datetime import date, datetime, timezone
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
    ("tokens_out", "BIGINT"), ("cost_usd", "DOUBLE"), ("prompt", "VARCHAR"), ("prompt_chars", "BIGINT"),
    ("command", "VARCHAR"), ("tool", "VARCHAR"), ("tool_class", "VARCHAR"), ("tool_use_id", "VARCHAR"), ("ok", "BOOLEAN"),
    ("exit", "BIGINT"), ("error", "VARCHAR"), ("error_chars", "BIGINT"), ("interrupted", "BOOLEAN"), ("duration_ms", "BIGINT"), ("skill", "VARCHAR"),
    ("subagent_type", "VARCHAR"), ("sub_id", "VARCHAR"), ("sub_model", "VARCHAR"), ("sub_tokens", "BIGINT"),
    ("sub_tool_calls", "BIGINT"), ("sub_duration_ms", "BIGINT"), ("in_subagent", "BOOLEAN"), ("agent_id", "VARCHAR"),
    ("agent_type", "VARCHAR"), ("args", "JSON"),
    ("lookup", 'STRUCT(kind VARCHAR, tool VARCHAR, query VARCHAR, paths VARCHAR[], hits BIGINT, "exit" BIGINT)[]'),
    ("cut", "BOOLEAN"), ("instructions", "STRUCT(kind VARCHAR, path VARCHAR, bytes BIGINT, sha VARCHAR)[]"),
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

# A shell command that prints a skill's SKILL.md, the skill's name its group (the skill_loads view).
SHELL_READ = (r"""^\s*(?:(?:\S*/)?(?:bash|sh|zsh)\s+-\w*c\s+['"])?(?:cd\s+\S+\s*&&\s*)?(?:cat|bat|head|tail|nl|less|more|sed)\s"""
              r"""(?:[^;&|<>#]*\s)?['"]?(?:[^\s'";&|<>=]*/)?skills/([A-Za-z0-9][\w.-]*)/SKILL\.md(?:['"]|\s|[|;&<>]|$)""")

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

-- A tool call. Of a shell command the log keeps its text, credentials redacted and cut
-- (`command`), and its length; `program` is its first word, after a `bash -lc '` that wraps it
-- (as Codex sends one) and any `NAME=value` words, its folder stripped. Of an error, its start,
-- redacted, and its length.
CREATE VIEW tool_calls AS
SELECT ts, machine, agent, root AS session, repo, cwd, tool, tool_class, tool_use_id, ok, "exit", error, error_chars,
       COALESCE(interrupted, false) AS interrupted, duration_ms, COALESCE(in_subagent, false) AS in_subagent,
       agent_id, agent_type, skill, subagent_type, model, args->>'command' AS command,
       NULLIF(regexp_extract(args->>'command',
              '^\s*(?:(?:\S*/)?(?:bash|sh|zsh)\s+-\w*c\s+[''"])?(?:\w+=\S*\s+)*(?:\S*/)?([^\s/;&|()<>''"]+)', 1), '') AS program,
       TRY_CAST(args->>'command_chars' AS BIGINT) AS command_chars,
       args->>'path' AS path, args, lookup, COALESCE(cut, false) AS cut
FROM events_rooted WHERE event = 'tool';

CREATE VIEW prompts AS
SELECT ts, machine, agent, root AS session, repo, prompt, prompt_chars, command, COALESCE(in_subagent, false) AS in_subagent,
       agent_type, model
FROM events_rooted WHERE event = 'prompt';

-- A session. Antigravity ends a turn, never the session: its turn_end carries the token totals
-- of the session so far, and its sessions are never `closed`.
CREATE VIEW sessions AS
SELECT machine, agent, root AS session,
       min(ts) AS started, max(ts) AS ended, epoch(max(ts) - min(ts)) AS seconds,
       arg_min(repo, ts) FILTER (WHERE repo IS NOT NULL) AS repo,
       arg_min(cwd, ts) FILTER (WHERE cwd IS NOT NULL) AS cwd,
       arg_max(model, ts) FILTER (WHERE model IS NOT NULL AND NOT sub AND event <> 'subagent_stop') AS model,
       arg_min(source, ts) FILTER (WHERE event = 'session_start' AND NOT sub) AS source,
       arg_max(reason, ts) FILTER (WHERE event = 'session_end' AND NOT sub) AS reason,
       count(*) FILTER (WHERE event = 'session_end' AND NOT sub) > 0 AS closed,
       count(*) FILTER (WHERE event = 'turn_end' AND NOT sub) AS turns,
       count(*) FILTER (WHERE event = 'prompt' AND NOT sub) AS prompts,
       count(*) FILTER (WHERE event = 'tool') AS tool_calls,
       count(*) FILTER (WHERE event = 'tool' AND ok = false) AS failed_calls,
       count(*) FILTER (WHERE event = 'tool' AND sub) AS subagent_calls,
       count(*) FILTER (WHERE event = 'tool' AND tool_class = 'skill') AS skill_calls,
       count(*) FILTER (WHERE event = 'subagent_start') AS subagents,
       arg_max(tokens_in, ts) FILTER (WHERE event IN ('session_end', 'turn_end') AND NOT sub AND tokens_in IS NOT NULL) AS tokens_in,
       arg_max(tokens_cached, ts) FILTER (WHERE event IN ('session_end', 'turn_end') AND NOT sub AND tokens_cached IS NOT NULL) AS tokens_cached,
       arg_max(tokens_out, ts) FILTER (WHERE event IN ('session_end', 'turn_end') AND NOT sub AND tokens_out IS NOT NULL) AS tokens_out,
       arg_max(cost_usd, ts) FILTER (WHERE event IN ('session_end', 'turn_end') AND NOT sub AND cost_usd IS NOT NULL) AS cost_usd
FROM (SELECT *, COALESCE(in_subagent, false) AS sub FROM events_rooted)
GROUP BY machine, agent, root;

-- A skill load, however the harness did it: the Skill tool (Claude Code) when the call did not
-- fail, a command the user typed that names a plugin's skill, or a read of a skill's SKILL.md that
-- did not fail, in Codex, Grok and Antigravity (how they load one): the read tool on it, or a shell
-- command that starts with a reader (`cat`, `sed`, `head`...) printing it, after an optional
-- `cd <folder> &&` or a `bash -lc '` that wraps it. Claude Code reports its loads through the
-- Skill tool, so a read of a SKILL.md there (to edit it, say) is no load.
CREATE VIEW skill_loads AS
SELECT ts, machine, agent, session, repo, skill, CASE WHEN contains(skill, ':') THEN split_part(skill, ':', 1) END AS plugin,
       split_part(skill, ':', -1) AS name, how, in_subagent, agent_type
FROM (
  SELECT ts, machine, agent, session, repo, skill, 'tool' AS how, in_subagent, agent_type
  FROM tool_calls WHERE tool_class = 'skill' AND skill IS NOT NULL AND ok IS DISTINCT FROM false
  UNION ALL
  SELECT ts, machine, agent, session, repo, command, 'command', in_subagent, agent_type
  FROM prompts WHERE command IS NOT NULL
    AND (contains(command, ':') OR command IN (SELECT skill FROM plugin_skills))
  UNION ALL
  SELECT ts, machine, agent, session, repo, regexp_extract(path, '(?:^|/)skills/([A-Za-z0-9][\w.-]*)/SKILL\.md$', 1),
         'read', in_subagent, agent_type
  FROM tool_calls WHERE ok IS DISTINCT FROM false AND agent <> 'claude' AND tool_class = 'read'
    AND regexp_matches(path, '(?:^|/)skills/[A-Za-z0-9][\w.-]*/SKILL\.md$')
  UNION ALL
  SELECT ts, machine, agent, session, repo, regexp_extract(command, $$SHELL_READ$$, 1), 'read', in_subagent, agent_type
  FROM tool_calls WHERE ok IS DISTINCT FROM false AND agent <> 'claude' AND tool_class = 'shell'
    AND regexp_matches(command, $$SHELL_READ$$)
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
       r.args->>'description' AS description, TRY_CAST(r.args->>'prompt_chars' AS BIGINT) AS prompt_chars,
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

-- One row per instruction file a session loaded at its start: the `instructions` lists of the
-- session_start records, unnested. A size and a hash, never the text.
CREATE VIEW instruction_files AS
SELECT ts, machine, agent, root AS session, repo, cwd, COALESCE(in_subagent, false) AS in_subagent, n,
       item.kind AS kind, item.path AS path, item.bytes AS bytes, item.sha AS sha
FROM (SELECT *, unnest(instructions) AS item, generate_subscripts(instructions, 1) AS n
      FROM events_rooted WHERE event = 'session_start' AND instructions IS NOT NULL);

CREATE VIEW eval_trials AS SELECT * FROM eval_trials_all WHERE complete AND loaded;
CREATE VIEW eval_pairs AS SELECT * FROM eval_pairs_all WHERE complete AND loaded;
"""
VIEWS = VIEWS.replace("$$SHELL_READ$$", "'" + SHELL_READ.replace("'", "''") + "'")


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
        plugins = cc.plugins()
        repos = cc.repos()
        machine = cc.machine(env=False)  # as the log hook reads it: an ATLAS_MACHINE exported in a shell is not this machine's tag
        # Runs sit in the private folder of the checkout they measured: every checkout that lists a
        # plugin is read, not only the first (two clones of one marketplace each keep their own runs),
        # with the folder from before it was configured, the state folder's runs of a --repo no line
        # names, and the data folder's runs of a plugin with no configured source (one folder deeper):
        # the list the eval writer and its resume use too (an exported value counts).
        roots = cc.eval_roots()
    except cc.ConfigError as exc:
        raise Stop(f"The Atlas config cannot be used: {exc}") from exc
    evals = [dict(plugin=plugin, place="plugin" if plugin else "data", folder=folder, depth=2 if plugin else 3) for plugin, folder in roots]
    # Entries sit in the private folders of each checkout: about the checkout as a whole in its
    # own folder, about a plugin in the plugin's, for every checkout that lists it (the feedback
    # tool may write to any of them). Two checkouts with one folder name share it: listed once.
    owners = {folder: None for root in repos for folder in cc.private_dirs(root, None, "feedback")}
    for root in repos:
        owners.update({folder: plugin for plugin in sorted(cc.catalog(root)) for folder in cc.private_dirs(root, plugin, "feedback")})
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


def keyed(row: dict) -> bool:
    """Whether a derived row's trial key (agent, version, case, rep) is absent, a text or a whole
    number: a list or a map there cannot be compared with a run's plan."""
    return all(row.get(k) is None or isinstance(row[k], str) or (isinstance(row[k], int) and not isinstance(row[k], bool))
               for k in ("agent", "version", "case", "rep"))


def json_lines(path: Path, root: Path, needed: bool) -> tuple:
    """(the objects of a JSON Lines file, whether all of it was read). A file that is missing,
    cannot be read or has a line that is not a JSON object, or a row with an odd trial key, is not
    whole, and said so (a missing one only when `needed`: a run still going has none yet). A blank
    line is no row."""
    if not os.path.lexists(path):
        if needed:
            skip(path, f"derived file of an eval run marked complete: missing, so {PARTIAL}")
        return [], False
    text = read_text(path, root, READ_MAX, "derived file of an eval run")
    if text is None:
        return [], False
    rows, bad, odd = [], 0, 0
    for line in text.splitlines():
        if not line.strip():
            continue
        try:
            row = json.loads(line)
        except (ValueError, RecursionError):
            row = None
        if isinstance(row, dict) and sound(row) and keyed(row):
            rows.append(row)
        elif isinstance(row, dict) and sound(row):
            odd += 1
        else:
            bad += 1
    if bad:
        skip(path, f"derived file of an eval run: a line that is not a JSON object, or {UNSOUND}, so {PARTIAL}")
    if odd:
        skip(path, f"derived file of an eval run: a row whose agent, version, case or rep is not a text or a whole number, so {PARTIAL}")
    return rows, not bad and not odd


def whole_run(path: Path, manifest: dict, derived: dict) -> bool:
    """Whether the derived files of a run marked complete hold all of it: a row of trials.jsonl
    for every trial of the manifest's `plan`, and as many rows in each file as the manifest's
    `derived_rows` says the scorer wrote, when it says so. A copy cut at a line's end reads as
    JSON Lines, so only this tells it from the whole."""
    plan = manifest.get("plan")
    if isinstance(plan, list):
        keys = {tuple(k) for k in plan if isinstance(k, list) and len(k) == 4 and all(isinstance(x, (str, int)) for x in k)}
        have = {(r.get("agent"), r.get("version"), r.get("case"), r.get("rep")) for r in derived["trials.jsonl"][0]}
        if len(keys) != len(plan) or keys - have:
            skip(path, f"eval run marked complete: derived/trials.jsonl lacks a planned trial, so {PARTIAL}")
            return False
    counts = manifest.get("derived_rows")
    if isinstance(counts, dict):
        for name, file in (("trials", "trials.jsonl"), ("pairs", "pairs.jsonl")):
            if name in counts and counts[name] != len(derived[file][0]):
                skip(path, f"eval run marked complete: derived/{file} does not have the rows its manifest counts, so {PARTIAL}")
                return False
    return True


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
            if complete and loaded:
                loaded = whole_run(path, manifest, derived)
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
    """claude, codex, grok or antigravity from an entry's `Agent:` line, when it names one of them only."""
    named = [agent for agent in ("claude", "codex", "grok", "antigravity") if line and agent in line.lower()]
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
    """One row per feedback entry: <private folder>/feedback/<machine>/<file>.md, read from its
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


def table(title: str, fixed: tuple, rows: list, work: Path, extras: bool = True, shape: bool = False) -> str:
    """The SQL that makes table `title` from `rows`: the fixed columns, typed, then one column
    per other key. No rows, or `shape`: the same columns, empty."""
    columns = dict(fixed)
    if extras:
        # DuckDB folds the case of a column's name: a key whose folded name is taken is skipped, and
        # so is an empty or unprintable one. One odd key in a result file would break every query.
        taken = {c.casefold() for c in columns}
        for key in sorted({key for row in rows for key in row if isinstance(key, str) and 0 < len(key) <= 64 and key.isprintable()}):
            if key.casefold() not in taken:
                taken.add(key.casefold())
                columns[key] = extra_kind([row[key] for row in rows if row.get(key) is not None])
    if not rows or shape:
        return f"CREATE TABLE {title} ({', '.join(f'{name(c)} {kind}' for c, kind in columns.items())});\n"
    path = work / f"{title}.jsonl"
    with open(path, "w", encoding="utf-8") as f:
        for row in rows:
            f.write(json.dumps({c: clean(fits(row.get(c), kind)) for c, kind in columns.items()}, ensure_ascii=False) + "\n")
    spec = ", ".join(f"{lit(c)}: {lit(kind)}" for c, kind in columns.items())
    return (f"CREATE TABLE {title} AS SELECT * FROM read_json({lit(path)}, format='newline_delimited', "
            f"columns={{{spec}}});\n")


def since_bounds(since: str) -> tuple:
    """(the first month folder of the log to read, the moment `since` starts here, as ISO 8601 with
    its offset). The hook names a month folder after the record's time in UTC, and `since` is a
    month of this computer's time zone: east of UTC its first hours are in the folder of the month
    before, so that folder is read too, and the rows before the start are left out."""
    start = datetime(int(since[:4]), int(since[5:7]), 1).astimezone()
    return start.astimezone(timezone.utc).strftime("%Y-%m"), start.isoformat()


def events_table(found: dict, since, work: Path, shape: bool = False) -> str:
    """The SQL that loads the log. DuckDB reads the files itself, each one named, through a link in
    the work folder: a name is a glob to DuckDB, and the data folder's own path may hold a `[` or
    a `*`. A record's machine is the folder it sits in, whatever its `machine` field says.
    `shape`: the empty table only."""
    sql = f"CREATE TABLE events ({', '.join(f'{name(c)} {kind}' for c, kind in EVENTS)}, filename VARCHAR);\n"
    first, start = since_bounds(since) if since else (None, None)
    files = [] if shape else log_files(found["logs"], first)
    if not files:
        return sql
    link = work / "log"
    if not link.is_symlink():  # made once: a query that runs again without the views reuses it
        link.symlink_to(found["logs"], target_is_directory=True)
    names = ", ".join(lit(f"{link}/{machine}/{month}/{file}") for machine, month, file, _ in files)
    spec = ", ".join(f"{lit(c)}: {lit(kind)}" for c, kind in EVENTS)
    real = f"{lit(found['logs'])} || substr(filename, {len(str(link)) + 1})"
    return sql + (f"INSERT INTO events BY NAME SELECT * EXCLUDE (filename, machine), split_part(filename, '/', -3) AS machine, "
                  f"{real} AS filename FROM read_json([{names}], "
                  f"format='newline_delimited', columns={{{spec}}}, ignore_errors=true, filename=true) "
                  f"WHERE v IS NOT NULL AND ts IS NOT NULL AND event IS NOT NULL"
                  + (f" AND ts >= CAST({lit(start)} AS TIMESTAMPTZ)" if start else "") + ";\n")


def gather(found: dict) -> dict:
    """The rows of every table but the log, read once for a query."""
    runs, trials, pairs = eval_rows(found["evals"])
    return dict(runs=runs, trials=trials, pairs=pairs, feedback=feedback_rows(found["feedback"]), skills=skill_rows(found["plugins"]))


def init_sql(found: dict, rows: dict, since, work: Path, views: list = (), shape: bool = False) -> str:
    """Everything DuckDB runs before the user's SQL: load the tables, define the views, then
    close the doors (no file, no extension, no network, no shell command, and no way to change
    that back: `.safe_mode` also locks the configuration). The plugins' and personal views come
    after the lock, so they read only what is loaded. `shape`: the same tables, empty."""
    return "".join([
        "SET autoinstall_known_extensions=false;\nSET autoload_known_extensions=false;\n",
        f"SET temp_directory={lit(work / 'tmp')};\n",
        events_table(found, since, work, shape),
        table("eval_runs", RUNS, rows["runs"], work, shape=shape),
        table("eval_trials_all", TRIALS, rows["trials"], work, shape=shape),
        table("eval_pairs_all", PAIRS, rows["pairs"], work, shape=shape),
        table("feedback", FEEDBACK, rows["feedback"], work, extras=False, shape=shape),
        table("plugin_skills", SKILLS, rows["skills"], work, extras=False, shape=shape),
        VIEWS,
        lock(),
        views_sql(views),
    ])


# --- the views of plugins and your own -----------------------------------------------------
#
# A plugin may ship views in <its source>/.compound/views/*.sql, and you may keep your own in
# compound/views/*.sql beside the Atlas config file. A view file is SQL from a repository: only
# `CREATE [OR REPLACE] VIEW <name> AS SELECT ...` (or `AS WITH ...`) is loaded, into a schema of
# the plugin's own (`personal` for yours), after DuckDB is locked. Each view is checked in two
# throwaway DuckDB runs first, so one that fails is skipped and never stops the query.

LOCK = "SET enable_external_access=false;\n.safe_mode\n"
# DuckDB 2.0's .safe_mode locks the configuration; an older one (1.3.2) leaves it open, and a
# `SET lock_configuration` after a lock that holds is an error. So every query first reads the
# lock after LOCK in a throwaway run (probe_lock), and unless it reads `true`, this line closes it
# for every run after.
CLOSE = []


def lock() -> str:
    return LOCK + "".join(CLOSE)


def probe_lock(binary: str, work: Path) -> None:
    """Whether LOCK alone locks the configuration of this DuckDB, asked once per query, views or
    none: `false` adds the line that closes it. No answer stops the query: nothing runs unlocked."""
    token = "atlas-lock-" + secrets.token_hex(8)
    out, err = check_run(binary, work, LOCK, f"SELECT {lit(token + ' ')} || CAST(current_setting('lock_configuration') AS VARCHAR);\n",
                         "lock.sql")
    lines = out.splitlines()
    if f"{token} false" in lines and not CLOSE:
        CLOSE.append("SET lock_configuration=true;\n")
    elif f"{token} true" not in lines and f"{token} false" not in lines:
        raise Stop(f"DuckDB could not be checked before the query, so nothing was queried: {first_line(err)}")
RESERVED = {"main", "personal", "temp", "system", "information_schema", "pg_catalog", "memory"}  # DuckDB's schemas and catalogs, and yours
# The names of the built-in tables (init_sql) and views (VIEWS). A view of that name in a plugin's
# schema would change what every other view of that schema reads by the bare name: DuckDB looks
# in the view's own schema first. The selftest checks this list against what DuckDB has in `main`.
BUILT_IN = frozenset(("events", "eval_runs", "eval_trials_all", "eval_pairs_all", "feedback", "plugin_skills")
                     + tuple(re.findall(r"(?m)^CREATE VIEW (\w+) AS", VIEWS)))
SCHEMA = re.compile(r"[A-Za-z_][A-Za-z0-9_]{0,62}\Z")
HEAD = re.compile(r"CREATE\s+(?:OR\s+REPLACE\s+)?VIEW\s+([A-Za-z_][A-Za-z0-9_]{0,62})\s+AS(?![\w$])", re.I)
BODY = re.compile(r"(?:SELECT|WITH)(?![\w$])", re.I)
DOLLAR = re.compile(r"\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$")
VIEW_MAX = 256 * 1024       # bytes read of a view file
PLACE_FILES = 64            # view files read per folder (a plugin's, or yours), in name order
PLACE_STATEMENTS = 256      # statements read per folder
ALL_FILES = 256             # view files read in all
ALL_STATEMENTS = 1024       # statements read in all
PLACE_BYTES = 1024 * 1024   # bytes of view files read per folder: each is split in Python, so the bytes cost time too
ALL_BYTES = 4 * 1024 * 1024  # bytes of view files read in all
CHECK_SECONDS = 20          # each check run of the views: past it, no view is loaded
QUERY_SECONDS = 300         # the query's own DuckDB run: past it, DuckDB is stopped (--timeout changes it)
NOTES = []                  # what was not loaded of the view files, said on stderr
ACCEPTED = "only `CREATE [OR REPLACE] VIEW <name> AS SELECT ...` (or `AS WITH ...`) is loaded, with <name> one plain name"


def note(text: str) -> None:
    NOTES.append(f"query.sh: views: {text}")


def word_char(c: str) -> bool:
    return c.isalnum() or c == "_"


def comment_end(text: str, i: int) -> int:
    """The index after the `*/` that closes the comment opened at `i`, or -1. Comments nest, as in DuckDB."""
    depth, i = 1, i + 2
    while i < len(text):
        if text.startswith("/*", i):
            depth, i = depth + 1, i + 2
        elif text.startswith("*/", i):
            depth, i = depth - 1, i + 2
            if not depth:
                return i
        else:
            i += 1
    return -1


def split_sql(text: str) -> list:
    """(statement, problem) for each statement of a view file, split at every `;` that is not in a
    string ('it''s', E'it\\'s', $tag$...$tag$), a quoted name ("a""b") or a comment (`--`, nested
    `/* */`), the way DuckDB reads them. Each comment becomes a space: the DuckDB shell's own
    reader takes a quote inside a nested comment for an open string. `problem` is why the
    statement cannot be loaded: a quote or a comment never closed, a `$` that opens no string, or
    an E'' string, which the shell's reader splits wrongly. A statement of spaces and comments
    only is no statement."""
    found, parts, start, i, n, problem = [], [], 0, 0, len(text), None
    while i < n:
        c = text[i]
        if text.startswith("--", i) or text.startswith("/*", i):
            end = text.find("\n", i) if c == "-" else comment_end(text, i)
            if end < 0 and c == "/":
                problem = problem or "a comment that is never closed"
            parts.append(text[start:i] + " ")
            start = i = n if end < 0 else end
        elif c in "'\"":
            escapes = c == "'" and i > 0 and text[i - 1] in "eE" and (i < 2 or not word_char(text[i - 2]))
            j = i + 1
            while j < n:
                if escapes and text[j] == "\\":
                    j += 2
                elif text.startswith(c + c, j):
                    j += 2
                elif text[j] == c:
                    break
                else:
                    j += 1
            if j >= n:
                problem = problem or "a quote that is never closed"
            elif escapes:  # the DuckDB shell's reader does not know `\'`: it would split there
                problem = problem or "an E'...' string (write '...', with '' for a quote)"
            i = j + 1
        elif c == "$":
            tag = DOLLAR.match(text, i)
            end = text.find(tag.group(0), tag.end()) if tag and not (i and word_char(text[i - 1])) else None
            if end is None:
                problem, i = problem or "a `$` outside a string", i + 1
            elif end < 0:
                problem, i = problem or "a $-quoted string that is never closed", n
            else:
                i = end + len(tag.group(0))
        elif c == ";":
            found.append(("".join(parts) + text[start:i], problem))
            parts, start, i, problem = [], i + 1, i + 1, None
        else:
            i += 1
    found.append(("".join(parts) + text[start:], problem))
    return [(statement, problem) for statement, problem in found if problem or statement.strip()]


def view_statement(text: str) -> tuple:
    """(dict(name, body), None) for a statement of split_sql that makes one view, else (None, why not)."""
    if re.search(r"(?m)^\s*\.", text):
        return None, "a line starts with a dot (a command of the DuckDB shell)"
    code = text.lstrip()
    head = HEAD.match(code)
    if not head or not BODY.match(code[head.end():].lstrip()):
        return None, ACCEPTED
    return dict(name=head.group(1), body=code[head.end():]), None


def linked(source: Path) -> bool:
    """Whether a plugin's views folder is reached through a link, or leads outside the plugin:
    its files would come from wherever the link points, not from the plugin."""
    compound = source / ".compound"
    if os.path.islink(compound) or os.path.islink(compound / "views"):
        return True
    return (compound / "views").is_dir() and not os.path.realpath(compound / "views").startswith(os.path.realpath(source) + os.sep)


def view_places(found: dict) -> list:
    """Where view files are read from: each configured plugin's .compound/views/, in a schema named
    after the plugin (`-` becomes `_`), and yours, beside the config file, in `personal`. A plugin
    whose schema name is not a plain SQL name, is one DuckDB or yours has, or is another plugin's
    too (`a-b` and `a_b`, in any case) has its views skipped: no plugin takes another's schema.
    So does a plugin whose views folder is reached through a link (see linked())."""
    places = [dict(plugin=plugin, schema=plugin.replace("-", "_"), folder=source / ".compound" / "views", linked=linked(source))
              for plugin, source in found["plugins"].items()]
    places.append(dict(plugin=None, schema="personal", folder=found["config"].parent / "compound" / "views", linked=False))
    for place in places:
        schema = place["schema"]
        others = [q["plugin"] for q in places if q is not place and q["schema"].casefold() == schema.casefold()]
        place["files"] = sorted(place["folder"].glob("*.sql")) if place["folder"].is_dir() and not place["linked"] else []
        place["skip"] = None
        if place["plugin"] is None:
            continue
        if place["linked"]:
            place["skip"] = "its .compound or views folder is a link, or leads outside the plugin"
        elif not SCHEMA.match(schema):
            place["skip"] = f"its schema name `{schema}` is not a plain SQL name"
        elif schema.casefold() in RESERVED:
            place["skip"] = f"its schema name `{schema}` is one DuckDB or your own views use"
        elif others:
            place["skip"] = f"its schema name `{schema}` is also that of plugin {others[0]}"
    return places


def view_candidates(places: list) -> list:
    """Every view of the view files that passes the checks made here, in file order. What does
    not is said on stderr, with its file and statement number, and the rest still loads. The files,
    bytes and statements read are capped, per folder and in all (every statement counts, a refused one
    too): what is past a cap is skipped with one line, so many files cannot hold up the query."""
    found, files, statements, read = [], 0, 0, 0
    for place in places:
        if place["linked"]:
            note(f"plugin {place['plugin']}: its view files are skipped, {place['skip']}")
            continue
        if not place["files"]:
            continue
        if place["skip"]:
            note(f"plugin {place['plugin']}: its {len(place['files'])} view file(s) are skipped, {place['skip']}")
            continue
        if len(place["files"]) > PLACE_FILES:
            who = f"plugin {place['plugin']}" if place["plugin"] else "your own views"
            note(f"{who}: {len(place['files']) - PLACE_FILES} view file(s) are skipped, past the limit of {PLACE_FILES} files per folder")
        own = own_bytes = 0
        for path in place["files"][:PLACE_FILES]:
            if files == ALL_FILES:
                note(f"{path} and the view files after it are skipped, past the limit of {ALL_FILES} files in all")
                return found
            files += 1
            text = read_text(path, place["folder"], VIEW_MAX, "view file")
            if text is None:
                continue
            size = len(text.encode("utf-8"))
            if read + size > ALL_BYTES:
                note(f"{path} and the view files after it are skipped, past the limit of {ALL_BYTES:,} bytes in all")
                return found
            if own_bytes + size > PLACE_BYTES:
                note(f"{path} and the folder's view files after it are skipped, past the limit of {PLACE_BYTES:,} bytes per folder")
                break
            read, own_bytes = read + size, own_bytes + size
            if "\0" in text:
                note(f"{path}: skipped, it holds a NUL byte")
                continue
            for n, (statement, problem) in enumerate(split_sql(text), 1):
                if statements == ALL_STATEMENTS:
                    note(f"{path}: statement {n} on, and the view files after it, are skipped, past the limit of {ALL_STATEMENTS} statements in all")
                    return found
                if own == PLACE_STATEMENTS:
                    note(f"{path}: statement {n} on, and the folder's view files after it, are skipped, "
                         f"past the limit of {PLACE_STATEMENTS} statements per folder")
                    break
                statements, own = statements + 1, own + 1
                view, why = (None, problem) if problem else view_statement(statement)
                if view and view["name"].casefold() in BUILT_IN:
                    view, why = None, f"{place['schema']}.{view['name']} has the name of a built-in table or view"
                if not view:
                    note(f"{path}, statement {n}: skipped, {why}")
                    continue
                found.append(dict(view, schema=place["schema"], where=f"{path}, statement {n}"))
            else:
                continue
            break  # the folder's statement limit: none of its later files is read
    return found


def view_sql(view: dict) -> str:
    """The statement that makes a view, in its schema. The `;` goes on a line of its own: the
    body may end in a `--` comment."""
    return f"CREATE VIEW {name(view['schema'])}.{name(view['name'])} AS\n{view['body'].rstrip()}\n;\n"


def views_sql(views: list) -> str:
    return "".join(f"CREATE SCHEMA {name(s)};\n" for s in dict.fromkeys(v["schema"] for v in views)) + "".join(map(view_sql, views))


def check_run(binary: str, work: Path, init: str, sql: str, file: str = "check.sql") -> tuple:
    """(stdout, stderr) of a throwaway DuckDB that runs `init` (written to `file` in the work
    folder), then `sql` without stopping at an error. One that runs past CHECK_SECONDS is stopped,
    with nothing on stdout: no view loads."""
    path = work / file
    path.write_text(init, encoding="utf-8")
    try:
        _, out, err = duckdb([binary, "-init", str(path), "-list", ":memory:"], sql, work, CHECK_SECONDS)
    except subprocess.TimeoutExpired:
        return "", f"the check took over {CHECK_SECONDS} second(s)"
    return out, err


def tagged(out: str, token: str):
    """The JSON a check run printed after `token`, or None."""
    for line in out.splitlines():
        if line.startswith(token):
            try:
                return json.loads(line[len(token):])
            except ValueError:
                return None
    return None


def first_line(stderr: str) -> str:
    return (quiet(stderr).strip().splitlines() or ["no reason given"])[0][:300]


def checked_views(binary: str, work: Path, found: dict, rows: dict, since, views: list) -> list:
    """The views DuckDB accepts, in order. Two throwaway runs, both locked as the query is. The
    first only parses: DuckDB's own parser must read each view's body as exactly one SELECT,
    whatever split_sql made of the file, before any body runs as SQL. The second makes the views
    that pass, over empty tables with the query's columns, and lists the ones it made. The query
    loads only those, so a view that fails never stops it. A check that cannot run loads none."""
    if not views:
        return []
    token = "atlas-views-" + secrets.token_hex(8)
    values = ", ".join(f"({k}, {lit(view['body'])})" for k, view in enumerate(views))
    out, err = check_run(binary, work, lock(), (
        f"SELECT {lit(token)} || COALESCE(CAST(to_json(list(k ORDER BY k) FILTER (WHERE ok)) AS VARCHAR), '[]') FROM ("
        f"SELECT k, (j->>'error') = 'false' AND json_array_length(j->'statements') = 1 AS ok FROM ("
        f"SELECT k, json_serialize_sql(b) AS j FROM (VALUES {values}) t(k, b)));\n"))
    parsed = tagged(out, token)
    if not isinstance(parsed, list):
        note(f"DuckDB could not check the view files, so none is loaded: {first_line(err)}")
        return []
    for k, view in enumerate(views):
        if k not in parsed:
            note(f"{view['where']}: skipped, DuckDB does not read what follows AS as one SELECT statement")
    views = [view for k, view in enumerate(views) if k in parsed]
    if not views:
        return []
    # After each view, the number of views made so far: view k is made when it grew. A name goes to
    # the first definition that DuckDB makes, so one that does not bind reserves nothing.
    count = "count(*) AS m FROM duckdb_views() WHERE NOT internal AND schema_name <> 'main';\n"
    marks = "".join(f"SELECT error({lit(f'{token} {k}')});\n{view_sql(view)}SELECT {lit(f'made-{token} {k} ')} || {count}"
                    for k, view in enumerate(views))
    out, err = check_run(binary, work, init_sql(found, rows, since, work, shape=True), (
        "".join(f"CREATE SCHEMA {name(s)};\n" for s in dict.fromkeys(v["schema"] for v in views)) + marks
        + f"SELECT error({lit(token + ' end')});\n"
        + f"SELECT {lit(token)} || COALESCE(CAST(to_json(list([schema_name, view_name])) AS VARCHAR), '[]') "
        + "FROM duckdb_views() WHERE NOT internal AND schema_name <> 'main';\n"))
    made = tagged(out, token)
    if not isinstance(made, list):
        note(f"DuckDB could not check the view files, so none is loaded: {first_line(err)}")
        return []
    made = {(schema.casefold(), view.casefold()) for schema, view in made}
    why, mark = {}, None
    for line in quiet(err).splitlines():
        found_mark = re.search(re.escape(token) + r" (\d+|end)\b", line)
        if found_mark:
            mark = found_mark.group(1)
        elif mark is not None and mark != "end" and line.strip():
            why.setdefault(int(mark), line.strip()[:300])
    counts = {int(m.group(1)): int(m.group(2)) for m in re.finditer(r"(?m)^made-" + re.escape(token) + r" (\d+) (\d+)$", out)}
    kept, owner, before = [], {}, 0
    for k, view in enumerate(views):
        key = (view["schema"].casefold(), view["name"].casefold())
        grew = counts.get(k, before) > before
        before = counts.get(k, before)
        if key in owner:
            note(f"{view['where']}: skipped, {view['schema']}.{view['name']} is already made by {owner[key]}")
        elif grew and key in made:
            owner[key] = view["where"]
            kept.append(view)
        else:
            note(f"{view['where']}: skipped, {why.get(k, 'DuckDB could not make it')}")
    return kept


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


# How DuckDB starts: in a process group of its own, through this short Python program. It forks a
# watcher, then becomes DuckDB. The watcher waits on a pipe whose only write end the query holds,
# and kills the group when that end closes: when the query ends, however it ends, a kill -9 too.
GUARD = """import os, signal, sys
fd = int(sys.argv[1])
if os.fork() == 0:
    try:
        null = os.open(os.devnull, os.O_RDWR)
        for n in (0, 1, 2):
            os.dup2(null, n)
        while os.read(fd, 1):
            pass
        os.killpg(0, signal.SIGKILL)
    finally:
        os._exit(0)
os.close(fd)
os.execv(sys.argv[2], sys.argv[2:])
"""


def duckdb(argv: list, sql: str, work: Path, seconds: float) -> tuple:
    """(exit status, stdout, stderr) of DuckDB run as `argv`, with `sql` on its input. Past
    `seconds`, or when anything stops the query first (an error, a signal), its whole process group
    is killed before the query goes on: subprocess.TimeoutExpired in the first case."""
    lifeline, held = os.pipe()  # neither end is inherited: the guard gets `lifeline` by pass_fds
    proc = None
    try:
        proc = subprocess.Popen([sys.executable, "-I", "-S", "-c", GUARD, str(lifeline), *argv], stdin=subprocess.PIPE,
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=child_env(work), cwd=work, encoding="utf-8",
                                errors="replace", start_new_session=True, pass_fds=(lifeline,))
        out, err = proc.communicate(sql, timeout=seconds)
        return proc.returncode, out, err
    finally:
        if proc is not None and proc.returncode is None:  # not reaped yet, so its group id is still its own
            try:
                os.killpg(proc.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            proc.communicate()
        os.close(lifeline)
        os.close(held)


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
    the name is never removed. No process is looked for or signalled here: each DuckDB has a
    watcher that kills its process group when the query that started it ends, however it ends."""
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


def run(sql: str, output: str, since, views: bool = True, seconds: float = QUERY_SECONDS) -> int:
    found = sources()
    binary = duckdb_path()
    temp = Path(tempfile.gettempdir())
    sweep(temp)
    for signum in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
        signal.signal(signum, ended)
    work = make_work(temp)
    try:
        if re.search(r"[*?\[]", str(work)):
            raise Stop(f"The temp folder {work} has a `*`, a `?` or a `[` in its path: set TMPDIR to another folder.")
        (work / "tmp").mkdir(mode=0o700)
        init = work / "init.sql"
        rows = gather(found)
        probe_lock(binary, work)
        loaded = checked_views(binary, work, found, rows, since, view_candidates(view_places(found))) if views else []
        init.write_text(init_sql(found, rows, since, work, loaded), encoding="utf-8")
        # The SQL goes on stdin: as an argument, SQL that looks like an option would be read as one.
        argv = [binary, "-init", str(init), f"-{output}", "-bail", ":memory:"]
        try:
            status, out, err = duckdb(argv, sql, work, seconds)
            # DuckDB stops at an error in its init file. When the query failed, the init is run
            # alone: if it fails too, a view the checks passed could not be made over the loaded
            # rows, and the query runs again without the views rather than fail every time.
            if status and loaded and duckdb(argv, "", work, seconds)[0]:
                note(f"the views could not be made over the loaded rows, so this query ran without them: {first_line(err)}")
                init.write_text(init_sql(found, rows, since, work), encoding="utf-8")
                status, out, err = duckdb(argv, sql, work, seconds)
        except subprocess.TimeoutExpired:
            raise Stop(f"The query ran past {seconds:g} seconds and DuckDB was stopped. Read less of the log (--since), "
                       "or give it more time (--timeout).", 124) from None
        sys.stdout.write(out)
        errors = quiet(err)
        if errors:
            print(errors, file=sys.stderr)
        return status
    finally:
        shutil.rmtree(work, ignore_errors=True)
        report_skipped()


def report_skipped() -> None:
    """One line on stderr per kind of input file this query left out, with one of them."""
    for reason, (count, example) in sorted(SKIPPED.items()):
        print(f"query.sh: left out {count} file(s), {reason}. One of them: {example}", file=sys.stderr)
    for line in NOTES:
        print(line, file=sys.stderr)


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
        views=[dict(plugin=p["plugin"], schema=p["schema"], folder=str(p["folder"]), files=[str(f) for f in p["files"]], skipped=p["skip"])
               for p in view_places(found)],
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
    p.add_argument("--no-views", action="store_true", help="load no view file, of a plugin or your own")
    p.add_argument("--timeout", metavar="SECONDS", type=float, default=QUERY_SECONDS,
                   help=f"stop DuckDB when the query runs longer (default {QUERY_SECONDS})")
    args = p.parse_args(argv)
    if args.since and not (MONTH.match(args.since) and 1970 <= int(args.since[:4]) <= 9998 and 1 <= int(args.since[5:]) <= 12):
        raise Stop("--since takes a month: YYYY-MM")
    if not (math.isfinite(args.timeout) and args.timeout > 0):
        raise Stop("--timeout takes a number of seconds above 0")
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
    return run(sql, args.output or "markdown", args.since, not args.no_views, args.timeout)


if __name__ == "__main__":
    for stream in (sys.stdin, sys.stdout, sys.stderr):  # DuckDB writes UTF-8; the locale may say otherwise
        stream.reconfigure(encoding="utf-8", errors="replace")
    try:
        sys.exit(main(sys.argv[1:]))
    except Stop as exc:
        print(exc, file=sys.stderr)
        sys.exit(exc.status)
