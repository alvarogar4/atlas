"""Ask the session log, the eval runs and the feedback entries a question in SQL, with DuckDB.

    query.sh "SELECT agent, count(*) FROM sessions GROUP BY ALL"     a table (the default)
    query.sh --json "SELECT ..."        the rows as JSON             --csv: as CSV
    query.sh -                          the SQL comes from stdin
    query.sh --since 2030-01 "..."      read the log from that month on (a large log loads faster)
    query.sh --paths                    what is read: folders, files, machines (JSON)
    query.sh --console                  an interactive DuckDB with the same tables

Every call starts DuckDB in memory, loads the files that are there at that moment and throws the
database away: there is no database file to keep, so nothing to lock and nothing to rebuild when
another machine's files are copied in. Once the tables are loaded DuckDB is locked: the SQL
cannot read or write a file, load an extension or reach the network. Nothing leaves this
computer. The tables and views are described in ../reference/schema.md.
"""
import sys

sys.dont_write_bytecode = True

import argparse
import json
import math
import os
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1] / "setup" / "tools"))

import compound_config as cc

MONTH = re.compile(r"\d{4}-\d{2}\Z")
STAMP = re.compile(r"\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}(:?\d{2})?)?)?\Z")
READ_MAX = 8 * 1024 * 1024  # bytes read of a manifest or of one derived file; a larger one is skipped
ENTRY_MAX = 256 * 1024      # bytes read of a feedback entry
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
        ("versions", "JSON"), ("agents", "JSON"), ("place", "VARCHAR"), ("folder", "VARCHAR"))
TRIALS = (("run_id", "VARCHAR"), ("machine", "VARCHAR"), ("plugin", "VARCHAR"), ("suite", "VARCHAR"), ("agent", "VARCHAR"),
          ("version", "VARCHAR"), ("case_id", "VARCHAR"), ("kind", "VARCHAR"), ("split", "VARCHAR"), ("rep", "BIGINT"),
          ("status", "VARCHAR"), ("secs", "DOUBLE"), ("passed", "BOOLEAN"), ("complete", "BOOLEAN"), ("folder", "VARCHAR"))
PAIRS = (("run_id", "VARCHAR"), ("machine", "VARCHAR"), ("plugin", "VARCHAR"), ("suite", "VARCHAR"), ("level", "VARCHAR"),
         ("agent", "VARCHAR"), ("case_id", "VARCHAR"), ("rep", "BIGINT"), ("a", "VARCHAR"), ("b", "VARCHAR"),
         ("winner", "VARCHAR"), ("complete", "BOOLEAN"), ("folder", "VARCHAR"))
FEEDBACK = (("id", "VARCHAR"), ("date", "DATE"), ("machine", "VARCHAR"), ("plugin", "VARCHAR"), ("category", "VARCHAR"),
            ("status", "VARCHAR"), ("title", "VARCHAR"), ("issue", "BIGINT"), ("issue_url", "VARCHAR"), ("pr", "VARCHAR"),
            ("session", "VARCHAR"), ("filename", "VARCHAR"))
SKILLS = (("plugin", "VARCHAR"), ("skill", "VARCHAR"))

VIEWS = r"""
-- Events with `root`: the session an event belongs to. Grok gives a subagent a session of its
-- own (its id is the subagent's id): its events are folded into the session that started it.
CREATE VIEW events_rooted AS
SELECT e.*, COALESCE(p.parent, e.session) AS root
FROM events e
LEFT JOIN (SELECT machine, agent, agent_id AS child, min(session) AS parent FROM events
           WHERE event = 'subagent_start' AND agent_id IS NOT NULL AND agent_id <> session
           GROUP BY machine, agent, agent_id) p
  ON p.machine = e.machine AND p.agent = e.agent AND p.child = e.session;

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
-- typed that names a plugin's skill, or a read of a skill's SKILL.md (how Codex and Grok load one).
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
  SELECT ts, machine, agent, session, repo, regexp_extract(COALESCE(path, command), '/skills/([A-Za-z0-9][\w.-]*)/SKILL\.md', 1),
         'read', in_subagent, agent_type
  FROM tool_calls WHERE tool_class IN ('read', 'shell')
    AND regexp_matches(COALESCE(path, command), '/skills/[A-Za-z0-9][\w.-]*/SKILL\.md')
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

CREATE VIEW eval_trials AS SELECT * FROM eval_trials_all WHERE complete;
CREATE VIEW eval_pairs AS SELECT * FROM eval_pairs_all WHERE complete;
"""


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

def log_months(logs: Path, since=None) -> list:
    """(machine, month, files, bytes) for every month folder of the log that has records."""
    found = []
    if not logs.is_dir():
        return found
    for machine in sorted(p for p in logs.iterdir() if p.is_dir() and cc.MACHINE.match(p.name)):
        for month in sorted(p for p in machine.iterdir() if p.is_dir() and MONTH.match(p.name)):
            files = [f for f in month.glob("*.jsonl") if f.is_file()]
            if files and (since is None or month.name >= since):
                found.append((machine.name, month.name, len(files), sum(f.stat().st_size for f in files)))
    return found


def sources() -> dict:
    """Every folder the tables are built from, whether it exists yet or not."""
    try:
        data = cc.data_dir(create=False)
        plugins = cc.plugins()
        repos = cc.repos()
        machine = cc.machine()
    except cc.ConfigError as exc:
        raise Stop(f"The Atlas config cannot be used: {exc}") from exc
    evals = [dict(plugin=plugin, place="plugin", folder=cc.local_dir(source, "evals", create=False), depth=2)
             for plugin, (source, _) in sorted(plugins.items())]
    evals.append(dict(plugin=None, place="data", folder=data / "evals", depth=3))  # runs of a plugin with no configured source
    # Entries about a checkout as a whole sit at its root, entries about a plugin beside its
    # source. A checkout that is one plugin is both: its folder is listed once, under the plugin.
    owners = {cc.local_dir(root, "feedback", create=False): None for root in repos}
    owners.update({cc.local_dir(source, "feedback", create=False): plugin for plugin, (source, _) in sorted(plugins.items())})
    feedback = [dict(plugin=plugin, folder=folder) for folder, plugin in owners.items()]
    return dict(config=cc.config_path(), machine=machine, data=data, logs=data / "logs", evals=evals, feedback=feedback,
                plugins={plugin: source for plugin, (source, _) in sorted(plugins.items())})


def read_text(path: Path, limit: int):
    """The text of a small file, or None when it cannot be read or is larger than `limit`."""
    try:
        with open(path, "rb") as f:
            raw = f.read(limit + 1)
    except OSError:
        return None
    return raw.decode("utf-8", "replace") if len(raw) <= limit else None


def json_lines(path: Path) -> list:
    """The objects of a JSON Lines file; a line that is not a JSON object is skipped."""
    rows = []
    for line in (read_text(path, READ_MAX) or "").splitlines():
        try:
            row = json.loads(line)
        except ValueError:
            continue
        if isinstance(row, dict):
            rows.append(row)
    return rows


def eval_rows(places: list):
    """(runs, trials, pairs) as rows, and per place what was found. A run is a folder with a
    manifest.json that parses; its trials and pairs carry the run's `complete` flag."""
    runs, trials, pairs = [], [], []
    for place in places:
        place.update(runs=0, complete=0, unreadable=0)
        if not place["folder"].is_dir():
            continue
        for path in sorted(place["folder"].glob("/".join(["*"] * place["depth"]) + "/manifest.json")):
            text = read_text(path, READ_MAX)
            try:
                manifest = json.loads(text) if text is not None else None
            except ValueError:
                manifest = None
            if not isinstance(manifest, dict):
                place["unreadable"] += 1
                continue
            folder = path.parent
            complete = manifest.get("complete") is True
            manifest.update(complete=complete, place=place["place"], folder=str(folder))
            manifest.setdefault("run_id", folder.name)
            manifest.setdefault("machine", folder.parent.name)
            manifest.setdefault("plugin", place["plugin"] or folder.parent.parent.name)
            runs.append(manifest)
            place["runs"] += 1
            place["complete"] += complete
            for rows, file in ((trials, "trials.jsonl"), (pairs, "pairs.jsonl")):
                for row in json_lines(folder / "derived" / file):
                    for key in ("run_id", "machine", "plugin", "suite"):
                        row.setdefault(key, manifest.get(key))
                    row.update(complete=complete, folder=str(folder))
                    row.setdefault("case_id", row.get("case"))  # `case` is a word of SQL: the same value under a name that needs no quotes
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


def feedback_rows(places: list) -> list:
    """One row per feedback entry: <source>/.local/feedback/<machine>/<file>.md, read from its
    frontmatter. The fields this depends on are listed in ../reference/schema.md."""
    rows = []
    for place in places:
        place["entries"] = 0
        if not place["folder"].is_dir():
            continue
        for path in sorted(place["folder"].glob("*/*.md")):
            text = read_text(path, ENTRY_MAX)
            if text is None:
                continue
            meta = front_matter(text)
            day = next((m.group(0) for m in (re.match(r"\d{4}-\d{2}-\d{2}", v or "") for v in (
                meta.get("date"), meta.get("created"), path.name)) if m), None)
            number = re.search(r"\d+", meta.get("issue_number") or meta.get("issue") or "")
            session = re.search(r"(?mi)^[-*] *Session id: *`?([A-Za-z0-9][\w.-]{7,})", text)
            rows.append(dict(
                id=meta.get("id") or None, date=day, machine=meta.get("machine") or path.parent.name,
                plugin=meta.get("plugin") or place["plugin"], category=meta.get("category") or None,
                status=meta.get("status") or None, title=meta.get("title") or path.stem,
                issue=int(number.group(0)) if number else None,
                issue_url=meta.get("issue_url") or (meta.get("issue") if "://" in (meta.get("issue") or "") else None),
                pr=meta.get("pr") or None,
                session=session.group(1) if session and re.search(r"\d", session.group(1)) else None, filename=str(path)))
            place["entries"] += 1
    return rows


def skill_rows(plugins: dict) -> list:
    return [dict(plugin=plugin, skill=path.parent.name) for plugin, source in plugins.items()
            for path in sorted(source.glob("skills/*/SKILL.md"))]


# --- rows to tables ------------------------------------------------------------------------

def fits(value, kind: str):
    """`value` when DuckDB can read it as `kind`, else None (one odd value must not stop a load)."""
    if kind == "JSON":
        return value
    if kind == "BOOLEAN":
        return value if isinstance(value, bool) else None
    if kind == "BIGINT":
        return value if isinstance(value, int) and not isinstance(value, bool) and abs(value) < 2 ** 63 else None
    if kind == "DOUBLE":
        return value if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value) else None
    if kind in ("TIMESTAMPTZ", "DATE"):
        return value if isinstance(value, str) and STAMP.match(value) else None
    return value if isinstance(value, str) else None


def extra_kind(values: list) -> str:
    """The column type for a key that is not in a table's fixed columns, from the values it has."""
    if not values or all(isinstance(v, str) for v in values):
        return "VARCHAR"
    if all(isinstance(v, bool) for v in values):
        return "BOOLEAN"
    if all(isinstance(v, int) and not isinstance(v, bool) and abs(v) < 2 ** 63 for v in values):
        return "BIGINT"
    if all(isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) for v in values):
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
        for key in sorted({key for row in rows for key in row if isinstance(key, str) and key not in columns and len(key) <= 64}):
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
    """The SQL that loads the log. DuckDB reads the files itself, through a link in the work
    folder: a pattern is a glob to DuckDB, and the data folder's own path may hold a `[` or a `*`."""
    sql = f"CREATE TABLE events ({', '.join(f'{name(c)} {kind}' for c, kind in EVENTS)}, filename VARCHAR);\n"
    months = log_months(found["logs"], since)
    if not months:
        return sql
    link = work / "log"
    link.symlink_to(found["logs"], target_is_directory=True)
    patterns = ", ".join(lit(f"{link}/{machine}/{month}/*.jsonl") for machine, month, _, _ in months)
    spec = ", ".join(f"{lit(c)}: {lit(kind)}" for c, kind in EVENTS)
    real = f"{lit(found['logs'])} || substr(filename, {len(str(link)) + 1})"
    return sql + (f"INSERT INTO events BY NAME SELECT * EXCLUDE (filename), {real} AS filename FROM read_json([{patterns}], "
                  f"format='newline_delimited', columns={{{spec}}}, ignore_errors=true, filename=true) "
                  f"WHERE v IS NOT NULL AND ts IS NOT NULL AND event IS NOT NULL;\n")


def init_sql(found: dict, since, work: Path) -> str:
    """Everything DuckDB runs before the user's SQL: load the tables, define the views, then
    close the doors (no file, no extension, no network, and no way to change that back)."""
    runs, trials, pairs = eval_rows(found["evals"])
    return "".join([
        "SET autoinstall_known_extensions=false;\nSET autoload_known_extensions=false;\n",
        events_table(found, since, work),
        table("eval_runs", RUNS, runs, work),
        table("eval_trials_all", TRIALS, trials, work),
        table("eval_pairs_all", PAIRS, pairs, work),
        table("feedback", FEEDBACK, feedback_rows(found["feedback"]), work, extras=False),
        table("plugin_skills", SKILLS, skill_rows(found["plugins"]), work, extras=False),
        VIEWS,
        "SET enable_external_access=false;\nSET lock_configuration=true;\n",
    ])


# --- running DuckDB ------------------------------------------------------------------------

def duckdb_path() -> str:
    found = shutil.which("duckdb")
    if not found:
        raise Stop(INSTALL, 3)
    return found


def child_env() -> dict:
    """What DuckDB gets of the environment: enough to find its way and to show times in the
    user's zone, nothing else."""
    keep = ("PATH", "HOME", "TZ", "LANG", "LC_ALL", "LC_CTYPE", "TERM", "TMPDIR")
    return {key: os.environ[key] for key in keep if key in os.environ}


def quiet(stderr: str) -> str:
    """DuckDB's messages without the lines it adds about itself (the init file it loaded, a hint
    about its own options) and without color codes."""
    lines = [re.sub(r"\x1b\[[0-9;]*m", "", line) for line in stderr.splitlines()]
    return "\n".join(line for line in lines if line.strip() and not line.startswith(("-- Loading resources from", "hint: ")))


def run(sql, output: str, since, console: bool = False) -> int:
    found = sources()
    binary = duckdb_path()
    work = Path(tempfile.mkdtemp(prefix="atlas-analytics-"))
    try:
        if re.search(r"[*?\[]", str(work)):
            raise Stop(f"The temp folder {work} has a `*`, a `?` or a `[` in its path: set TMPDIR to another folder.")
        init = work / "init.sql"
        init.write_text(init_sql(found, since, work), encoding="utf-8")
        command = [binary, "-init", str(init), f"-{output}", ":memory:"]
        if console:
            return subprocess.run(command, env=child_env()).returncode
        done = subprocess.run(command + [sql], env=child_env(), capture_output=True, encoding="utf-8", errors="replace",
                              stdin=subprocess.DEVNULL)
        sys.stdout.write(done.stdout)
        errors = quiet(done.stderr)
        if errors:
            print(errors, file=sys.stderr)
        return done.returncode
    finally:
        shutil.rmtree(work, ignore_errors=True)


def paths() -> dict:
    """What a query would read, for the user to check: nothing is loaded."""
    found = sources()
    months = log_months(found["logs"])
    runs, _, _ = eval_rows(found["evals"])
    feedback_rows(found["feedback"])
    machines = {}
    for machine, month, files, size in months:
        entry = machines.setdefault(machine, dict(months=[], files=0, bytes=0))
        entry["months"].append(month)
        entry["files"] += files
        entry["bytes"] += size
    return dict(
        config=str(found["config"]), machine=found["machine"], duckdb=shutil.which("duckdb"), data_dir=str(found["data"]),
        log=dict(folder=str(found["logs"]), files=sum(m["files"] for m in machines.values()),
                 bytes=sum(m["bytes"] for m in machines.values()), machines=machines),
        evals=[dict(plugin=p["plugin"], place=p["place"], folder=str(p["folder"]), runs=p["runs"], complete=p["complete"],
                    unreadable=p["unreadable"]) for p in found["evals"]],
        feedback=[dict(plugin=p["plugin"], folder=str(p["folder"]), entries=p["entries"]) for p in found["feedback"]],
        plugins={plugin: str(source) for plugin, source in found["plugins"].items()})


def main(argv: list) -> int:
    p = argparse.ArgumentParser(prog="query.sh", description=__doc__.split("\n\n")[0], add_help=True)
    p.add_argument("sql", nargs="?", help="the SQL to run; - reads it from stdin")
    shape = p.add_mutually_exclusive_group()
    shape.add_argument("--table", dest="output", action="store_const", const="markdown", help="a Markdown table (the default)")
    shape.add_argument("--json", dest="output", action="store_const", const="json", help="the rows as JSON")
    shape.add_argument("--csv", dest="output", action="store_const", const="csv", help="the rows as CSV")
    p.add_argument("--since", metavar="YYYY-MM", help="read the log from this month on")
    p.add_argument("--paths", action="store_true", help="print what is read, as JSON, and stop")
    p.add_argument("--console", action="store_true", help="an interactive DuckDB with the same tables")
    args = p.parse_args(argv)
    if args.since and not MONTH.match(args.since):
        raise Stop("--since takes a month: YYYY-MM")
    if args.paths:
        print(json.dumps(paths(), indent=2))
        return 0
    if args.console:
        if args.sql:
            raise Stop("--console takes no SQL: type it at the prompt")
        return run(None, args.output or "markdown", args.since, console=True)
    sql = sys.stdin.read() if args.sql == "-" else args.sql
    if not sql or not sql.strip():
        raise Stop("No SQL given. Example: query.sh \"SELECT agent, count(*) AS sessions FROM sessions GROUP BY ALL\"")
    # A line that starts with a dot is a command of the DuckDB shell, not SQL: `.sh` runs a
    # program, `.output` writes a file. Only SQL goes through.
    if re.search(r"(?m)^\s*\.", sql):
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
