# Query cookbook

`{SKILL_DIR}` is the `analytics` skill's folder. The self-test runs every query here. Run one with `"{SKILL_DIR}/tools/query.sh" "<the query>"`, starting from the closest and changing it. `SHOW TABLES` and `DESCRIBE <table>` list what there is; `schema.md` says what it means.

- A session is a machine, an agent and a session id together: join and count on all three.
- Times show in this computer's time zone. Change `INTERVAL 14 DAY` to look back further.
- With `--json`, a `sum()` of whole numbers comes back as text: cast it (`CAST(sum(tool_calls) AS BIGINT)`) when a program reads the result.

### What happened in the latest session, call by call?

```sql
WITH latest AS (SELECT machine, agent, session FROM sessions ORDER BY started DESC LIMIT 1)
SELECT e.ts, e.machine, e.event, e.tool, e.ok, e.duration_ms, e.in_subagent,
       COALESCE(e.args->>'path', e.args->>'command', e.skill, e.subagent_type, e.command) AS what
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

Only sessions that ended (`closed`) carry tokens, and Antigravity sessions per turn (`turns`). Grok reports none.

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

A failure is its tool, the program or file it was given, and the exit status. `error` is the start of the latest one.

```sql
SELECT agent, tool, COALESCE(program, path) AS what, "exit", count(*) AS times,
       arg_max(error, ts) AS latest_error, max(ts) AS last_seen
FROM tool_calls
WHERE ok = false
GROUP BY agent, tool, what, "exit"
ORDER BY times DESC, last_seen DESC
LIMIT 20;
```

### Which programs do I run in the shell?

`program` is a shell command's first word. Search `command` for a program after `|` or `&&`.

```sql
SELECT program, count(*) AS runs, count(DISTINCT (machine, agent, session)) AS sessions,
       count(*) FILTER (WHERE ok = false) AS failed, string_agg(DISTINCT agent, ', ' ORDER BY agent) AS agents
FROM tool_calls WHERE tool_class = 'shell' AND program IS NOT NULL
GROUP BY ALL
ORDER BY runs DESC, program
LIMIT 30;
```

### Which tools are slowest?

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

## Skills and subagents

`how` says how a load was seen: the Skill tool, a typed command, or a read of the skill's `SKILL.md`. `plugin_skills` lists the skills of the configured checkouts' plugins.

### Which skills were loaded each day?

```sql
SELECT CAST(ts AS DATE) AS day, name AS skill, count(*) AS loads, count(DISTINCT (machine, agent, session)) AS sessions,
       string_agg(DISTINCT agent, ', ' ORDER BY agent) AS agents, string_agg(DISTINCT how, ', ' ORDER BY how) AS how
FROM skill_loads
WHERE ts >= current_date - INTERVAL 14 DAY
GROUP BY ALL
ORDER BY day DESC, loads DESC, skill;
```

### Which skills of my plugins were not loaded in the last 30 days?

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

A lookup is a search or a read of the notes folder `ATLAS_BRAIN_PATH` names: without one, these return nothing. Whether a session missed a newer note takes rerunning its searches: `tools/newer.py` (see `SKILL.md`).

### How do agents find notes, per day and agent?

Per day and agent, over the sessions that searched or read the brain: searches per session, the usual first kind of search, searches and seconds to the first note read, the share of searches that follow a search with no read between, and sessions with no read.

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

### Which searches found nothing?

```sql
SELECT kind, tool, query, count(*) AS times, max(ts) AS last_seen
FROM lookups
WHERE kind <> 'read' AND (hits = 0 OR "exit" = 1)
GROUP BY ALL
ORDER BY times DESC, last_seen DESC
LIMIT 20;
```

### Which notes are read most?

```sql
SELECT note, count(*) AS reads, count(DISTINCT (machine, agent, session)) AS sessions, max(ts) AS last_read
FROM (SELECT unnest(paths) AS note, machine, agent, session, ts FROM lookups WHERE kind = 'read')
GROUP BY ALL
ORDER BY reads DESC, note
LIMIT 20;
```

## Eval runs

`eval_trials` and `eval_pairs` hold complete runs whose derived files were read whole. For a run still going, stopped or not read whole, use `eval_trials_all` and `eval_pairs_all`. A run is its machine and its run id together.

### Which eval runs are there?

```sql
SELECT run_id, machine, plugin, suite, scorer, status, complete, started, ended, place
FROM eval_runs
ORDER BY started DESC NULLS LAST, run_id DESC;
```

### How did each version do, per run and agent?

`scored` leaves out the trials that did not finish (`not_ok`), and the rate is over the scored ones.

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

It joins each entry to its session in the log, by machine, agent and session id, when the entry names them.

```sql
SELECT f.date, f.plugin, f.title, f.status, s.machine, s.agent, s.model, s.tool_calls, s.failed_calls, s.subagents,
       (SELECT string_agg(DISTINCT l.name, ', ' ORDER BY l.name) FROM skill_loads l
        WHERE l.session = s.session AND l.machine = s.machine AND l.agent = s.agent) AS skills
FROM feedback f
JOIN sessions s ON s.machine = f.machine AND s.agent = f.agent AND s.session = f.session
ORDER BY f.date DESC, f.title;
```
