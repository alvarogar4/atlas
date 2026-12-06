-- The built-in views, made after the tables are loaded (../reference/schema.md). query.ts puts the
-- pattern of a shell command that prints a SKILL.md in place of the two markers below.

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
