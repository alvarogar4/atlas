# Query cookbook

`{SKILL_DIR}` is the `analytics` skill's folder. Every query here is tested: change the closest and run it with `bun --no-env-file --config=/dev/null "{SKILL_DIR}/tools/query.ts" "<the query>"`.

- A session is a machine, an agent and a session id together: join and count on all three.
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

## Shell commands

`commands` has one row per program a shell call starts, read from the command line at query time. A plugin's view files build on it (`.compound/views/` of the plugin's checkout).

### Which text searches found nothing?

```sql
SELECT program, pattern, dir, count(*) AS times, max(ts) AS last_seen
FROM commands
WHERE targets IS NOT NULL AND NOT from_pipe -- a text search, of files
  AND ("exit" = 1 OR ("exit" IS NULL AND out_lines = 0 AND NOT list_contains(args, '-q') AND NOT list_contains(args, '--quiet')))
GROUP BY ALL
ORDER BY times DESC, last_seen DESC
LIMIT 20;
```

## Eval runs

A run is its machine and its run id together. For one still going, stopped or not read whole, use `eval_trials_all` and `eval_pairs_all`.

### Which eval runs are there?

```sql
SELECT run_id, machine, plugin, suite, scorer, status, complete, started, ended, place
FROM eval_runs
ORDER BY started DESC NULLS LAST, run_id DESC;
```

### How did each version do, per run and agent?

The rate is over `scored`, the trials that finished.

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

```sql
SELECT f.date, f.plugin, f.title, f.status, s.machine, s.agent, s.model, s.tool_calls, s.failed_calls, s.subagents,
       (SELECT string_agg(DISTINCT l.name, ', ' ORDER BY l.name) FROM skill_loads l
        WHERE l.session = s.session AND l.machine = s.machine AND l.agent = s.agent) AS skills
FROM feedback f
JOIN sessions s ON s.machine = f.machine AND s.agent = f.agent AND s.session = f.session
ORDER BY f.date DESC, f.title;
```
