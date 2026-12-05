# Query cookbook

`{SKILL_DIR}` is the `analytics` skill's folder. Every query here is tested: the skill's self-test runs each one on an empty data folder and on a generated log. Run one with:

```bash
"{SKILL_DIR}/tools/query.sh" "<the query>"
```

Start from the closest query and change it. The tables and their columns are in `schema.md`. Times are shown in this computer's time zone. Where a query looks back a number of days (`INTERVAL 14 DAY`), change the number.

A session is a machine, an agent and a session id together: two machines, or two agents on one machine, can log the same id. Join and count on all three.

With `--json`, DuckDB writes a `sum()` of whole numbers as text. When a program reads the result, cast it: `CAST(sum(tool_calls) AS BIGINT)`.

## Find your way

### What can I query?

```sql
SHOW TABLES;
```

### What columns does a table have?

```sql
DESCRIBE tool_calls;
```

### What happened in the latest session, call by call?

```sql
WITH latest AS (SELECT machine, agent, session FROM sessions ORDER BY started DESC LIMIT 1)
SELECT e.ts, e.machine, e.event, e.tool, e.ok, e.duration_ms, e.in_subagent,
       COALESCE(e.args->>'path', array_to_string(TRY_CAST(e.args->'programs' AS VARCHAR[]), '; '), e.skill, e.subagent_type,
                e.command) AS what
FROM events_rooted e
JOIN latest l ON e.machine = l.machine AND e.agent = l.agent AND e.root = l.session
ORDER BY e.ts;
```

## Sessions

### How many sessions per agent, machine and repository?

```sql
SELECT agent, machine, COALESCE(repo, '(no repository)') AS repo, count(*) AS sessions,
       sum(tool_calls) AS tool_calls, sum(failed_calls) AS failed_calls,
       round(median(seconds) / 60, 1) AS median_minutes
FROM sessions
GROUP BY ALL
ORDER BY sessions DESC, agent, machine, repo;
```

### How much did I use each agent per day?

```sql
SELECT CAST(started AS DATE) AS day, agent, count(*) AS sessions, sum(prompts) AS prompts,
       sum(tool_calls) AS tool_calls, sum(subagents) AS subagents
FROM sessions
WHERE started >= current_date - INTERVAL 14 DAY
GROUP BY ALL
ORDER BY day DESC, agent;
```

### What did the sessions cost, in tokens and money?

Claude Code reports tokens and cost when a session ends, Codex reports tokens, Grok reports neither. A session that never ended (a crash, a closed terminal) has none. Antigravity reports the session's tokens so far at the end of each turn (`turns`) and never ends a session.

```sql
SELECT CAST(started AS DATE) AS day, agent, model, count(*) AS sessions,
       sum(tokens_in) AS tokens_in, sum(tokens_cached) AS of_which_cached, sum(tokens_out) AS tokens_out,
       round(sum(cost_usd), 2) AS cost_usd
FROM sessions
WHERE (closed OR turns > 0) AND started >= current_date - INTERVAL 30 DAY
GROUP BY ALL
ORDER BY day DESC, agent, model;
```

### Which commands do I type?

```sql
SELECT command, count(*) AS times, count(DISTINCT (machine, agent, session)) AS sessions, max(ts) AS last_typed
FROM prompts
WHERE command IS NOT NULL AND NOT in_subagent
GROUP BY ALL
ORDER BY times DESC, command;
```

## Tools

### Which tools fail most, by tool and agent?

`unknown` counts the calls whose outcome the agent does not report (every Codex shell command, Grok tools other than its shell): they are left out of the rate.

```sql
SELECT agent, tool, count(*) AS calls,
       count(*) FILTER (WHERE ok = false) AS failed,
       count(*) FILTER (WHERE ok IS NULL) AS unknown,
       round(100.0 * count(*) FILTER (WHERE ok = false) / nullif(count(ok), 0), 1) AS failed_pct
FROM tool_calls
GROUP BY ALL
ORDER BY failed DESC, calls DESC, agent, tool;
```

### Which failures come back most often?

The log keeps no error message, only its length: a failure is told by its tool, the programs a shell command ran or the file a call was given, and the exit status.

```sql
SELECT agent, tool, COALESCE(array_to_string(programs, '; '), path) AS what, "exit", count(*) AS times,
       round(median(error_chars)) AS median_error_chars, max(ts) AS last_seen
FROM tool_calls
WHERE ok = false
GROUP BY agent, tool, what, "exit"
ORDER BY times DESC, last_seen DESC
LIMIT 20;
```

### Which programs do I run in the shell?

A shell command is kept as the programs it runs, with a subcommand for the programs that have known ones (`git commit`, `uv run`, `docker compose up`), never its arguments.

```sql
SELECT program, count(*) AS runs, count(DISTINCT (machine, agent, session)) AS sessions,
       count(*) FILTER (WHERE ok = false) AS failed, string_agg(DISTINCT agent, ', ' ORDER BY agent) AS agents
FROM (SELECT unnest(programs) AS program, machine, agent, session, ok FROM tool_calls WHERE tool_class = 'shell')
GROUP BY ALL
ORDER BY runs DESC, program
LIMIT 30;
```

### Which tools are slowest?

Codex does not report how long a tool took, so it has no rows here.

```sql
SELECT agent, tool, count(*) AS timed_calls, round(median(duration_ms)) AS median_ms,
       round(quantile_cont(duration_ms, 0.95)) AS p95_ms, max(duration_ms) AS max_ms,
       round(sum(duration_ms) / 60000.0, 1) AS total_minutes
FROM tool_calls
WHERE duration_ms IS NOT NULL
GROUP BY ALL
ORDER BY total_minutes DESC, median_ms DESC
LIMIT 20;
```

### Which single calls took longest?

```sql
SELECT ts, agent, tool, duration_ms, COALESCE(array_to_string(programs, '; '), path, skill) AS what, session
FROM tool_calls
WHERE duration_ms IS NOT NULL AND tool_class <> 'agent'
ORDER BY duration_ms DESC
LIMIT 20;
```

## Skills and subagents

### Which skills were loaded each day?

`how` says how the load was seen: the Skill tool, a command the user typed, or a read of the skill's `SKILL.md` (the only sign Codex, Grok and Antigravity give).

```sql
SELECT CAST(ts AS DATE) AS day, name AS skill, count(*) AS loads, count(DISTINCT (machine, agent, session)) AS sessions,
       string_agg(DISTINCT agent, ', ' ORDER BY agent) AS agents, string_agg(DISTINCT how, ', ' ORDER BY how) AS how
FROM skill_loads
WHERE ts >= current_date - INTERVAL 14 DAY
GROUP BY ALL
ORDER BY day DESC, loads DESC, skill;
```

### Which skills of my plugins were not loaded in the last 30 days?

`plugin_skills` lists the skills of the plugins in the configured checkouts. A skill with no load here was not loaded in Claude Code. For Codex, Grok and Antigravity it means only that no read of its `SKILL.md` was seen.

```sql
SELECT k.plugin, k.skill, max(l.ts) AS last_loaded
FROM plugin_skills k
LEFT JOIN skill_loads l ON l.name = k.skill AND (l.plugin IS NULL OR l.plugin = k.plugin)
GROUP BY ALL
HAVING max(l.ts) IS NULL OR max(l.ts) < current_date - INTERVAL 30 DAY
ORDER BY last_loaded NULLS FIRST, k.plugin, k.skill;
```

### Which skills of a list I give were not loaded in the last 30 days?

Put the skill names in the first line.

```sql
WITH wanted(skill) AS (VALUES ('humanizer'), ('translator'), ('analytics'))
SELECT w.skill, max(l.ts) AS last_loaded
FROM wanted w
LEFT JOIN skill_loads l ON l.name = w.skill
GROUP BY ALL
HAVING max(l.ts) IS NULL OR max(l.ts) < current_date - INTERVAL 30 DAY
ORDER BY last_loaded NULLS FIRST, w.skill;
```

### Which subagent types do I use, and what do they cost?

Claude Code reports a subagent's tokens when it returns. `tool_calls` and `failed_calls` are counted from the log, in every agent that has subagents.

```sql
SELECT agent, COALESCE(subagent_type, '(not named)') AS subagent_type, count(*) AS runs,
       round(median(COALESCE(reported_ms, duration_ms)) / 1000.0, 1) AS median_seconds,
       sum(tokens) AS tokens, round(avg(tokens)) AS tokens_per_run,
       sum(tool_calls) AS tool_calls, sum(failed_calls) AS failed_calls
FROM agent_runs
GROUP BY ALL
ORDER BY tokens DESC NULLS LAST, runs DESC, agent, subagent_type;
```

## Brain lookups

A lookup is a search or a read of the notes folder the Atlas config names (`ATLAS_BRAIN_PATH`). With no such folder configured, these return nothing.

### How do agents find notes, per day and agent?

For the sessions that searched or read the brain: the searches per session, the kind of search they usually start with, the searches and the seconds until the first note is read, the share of searches that follow another search with no note read in between, and the sessions that read no note.

```sql
WITH l AS (
  SELECT *, kind <> 'read' AS is_search,
         lag(kind) OVER (PARTITION BY machine, agent, session ORDER BY ts, tool_use_id, n) AS previous,
         min(ts) FILTER (WHERE kind = 'read') OVER (PARTITION BY machine, agent, session) AS first_read
  FROM lookups
), s AS (
  SELECT machine, agent, session, CAST(min(ts) AS DATE) AS day,
         count(*) FILTER (WHERE is_search) AS searches,
         COALESCE(arg_min(kind, ts) FILTER (WHERE is_search), '(read only)') AS first_search,
         CASE WHEN any_value(first_read) IS NOT NULL THEN count(*) FILTER (WHERE is_search AND ts <= first_read) END AS searches_to_read,
         epoch(any_value(first_read) - min(ts)) AS seconds_to_read,
         count(*) FILTER (WHERE is_search AND previous IS NOT NULL AND previous <> 'read') AS repeated
  FROM l
  GROUP BY machine, agent, session
)
SELECT day, agent, count(*) AS sessions, median(searches) AS searches_per_session,
       mode(first_search) AS usual_first_search, median(searches_to_read) AS searches_to_first_read,
       round(median(seconds_to_read), 1) AS seconds_to_first_read,
       round(100.0 * sum(repeated) / nullif(sum(searches), 0)) AS re_search_pct,
       count(*) FILTER (WHERE seconds_to_read IS NULL) AS sessions_with_no_read
FROM s
GROUP BY day, agent
ORDER BY day DESC, agent;
```

### Which kind of search does a session start with?

```sql
WITH first AS (
  SELECT machine, agent, session,
         COALESCE(arg_min(kind, ts) FILTER (WHERE kind <> 'read'), '(read only)') AS first_search
  FROM lookups
  GROUP BY machine, agent, session
), tally AS (
  SELECT agent, first_search, count(*) AS sessions FROM first GROUP BY agent, first_search
)
SELECT agent, first_search, sessions, round(100.0 * sessions / sum(sessions) OVER (PARTITION BY agent)) AS pct
FROM tally
ORDER BY agent, sessions DESC, first_search;
```

### Which searches found nothing?

```sql
SELECT kind, tool, query, count(*) AS times, max(ts) AS last_seen
FROM lookups
WHERE kind <> 'read' AND (hits = 0 OR "exit" = 1)
GROUP BY ALL
ORDER BY times DESC, last_seen DESC
LIMIT 20;
```

### Did a session miss a newer note?

SQL cannot tell: it takes rerunning the search. Run `tools/newer.py` (see `SKILL.md`), which reruns this machine's searches through QMD and lists a newer note on the same topic that the session never read.

### Which notes are read most?

```sql
SELECT note, count(*) AS reads, count(DISTINCT (machine, agent, session)) AS sessions, max(ts) AS last_read
FROM (SELECT unnest(paths) AS note, machine, agent, session, ts FROM lookups WHERE kind = 'read')
GROUP BY ALL
ORDER BY reads DESC, note
LIMIT 20;
```

## Eval runs

`eval_trials` and `eval_pairs` hold complete runs only, and only those whose derived files were read whole (`loaded`). To look at a run that is still going, that stopped or that was not read whole, use `eval_trials_all` and `eval_pairs_all`. A run is its machine and its run id together: two machines can have a run with the same id.

### Which eval runs are there?

```sql
SELECT run_id, machine, plugin, suite, scorer, status, complete, started, ended, place
FROM eval_runs
ORDER BY started DESC NULLS LAST, run_id DESC;
```

### How did each version do, per run and agent?

`scored` leaves out the trials that did not finish (`not_ok`); the rate is over the scored ones.

```sql
SELECT plugin, suite, machine, run_id, agent, version, count(*) AS trials, count(passed) AS scored,
       count(*) FILTER (WHERE status <> 'ok') AS not_ok,
       round(100.0 * count(*) FILTER (WHERE passed) / nullif(count(passed), 0), 1) AS passed_pct,
       round(median(secs), 1) AS median_seconds
FROM eval_trials
GROUP BY ALL
ORDER BY plugin, suite, run_id DESC, machine, agent, version;
```

### Which cases does a version fail?

```sql
SELECT plugin, suite, case_id, agent, version, count(*) AS trials, count(*) FILTER (WHERE passed = false) AS failed
FROM eval_trials
GROUP BY ALL
HAVING count(*) FILTER (WHERE passed = false) > 0
ORDER BY failed DESC, plugin, suite, case_id, agent, version
LIMIT 30;
```

### Which version won the matched comparisons?

```sql
SELECT plugin, suite, machine, run_id, agent, a, b,
       count(*) FILTER (WHERE winner = a) AS a_wins, count(*) FILTER (WHERE winner = b) AS b_wins,
       count(*) FILTER (WHERE winner = 'tie') AS ties
FROM eval_pairs
WHERE level = 'case'
GROUP BY ALL
ORDER BY run_id DESC, machine, agent, a, b;
```

## Feedback

### What feedback is on file, per plugin, category and status?

```sql
SELECT COALESCE(plugin, '(repository)') AS plugin, category, status, count(*) AS entries,
       min(date) AS oldest, max(date) AS newest
FROM feedback
GROUP BY ALL
ORDER BY entries DESC, plugin, category, status;
```

### What happened in the sessions that led to feedback?

An entry names its session and its agent when the agent knew them, and the machine it was written on is the machine of that session. The join finds the ones whose session is in the log: an entry that does not name one of the three agents finds none.

```sql
SELECT f.date, f.plugin, f.title, f.status, s.machine, s.agent, s.model, s.tool_calls, s.failed_calls, s.subagents,
       (SELECT string_agg(DISTINCT l.name, ', ' ORDER BY l.name) FROM skill_loads l
        WHERE l.session = s.session AND l.machine = s.machine AND l.agent = s.agent) AS skills
FROM feedback f
JOIN sessions s ON s.machine = f.machine AND s.agent = f.agent AND s.session = f.session
ORDER BY f.date DESC, f.title;
```
