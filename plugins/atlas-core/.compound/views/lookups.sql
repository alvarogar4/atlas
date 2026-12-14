-- Brain lookups: one row per search or read of the notes folder ATLAS_BRAIN_PATH names, from the
-- shell programs of the log (main.commands) and the read and search tools (main.tool_calls). A path
-- counts when its text is inside the folder: a folder reached through a link, or a relative path
-- read after a `cd` in an earlier call, is not seen. Without ATLAS_BRAIN_PATH the view is empty.
-- kind: qmd_query, qmd_search, grep (any text search), obsidian, read. paths: brain-relative.
-- hits and exit: the call's output lines and exit code, when the call is that one program alone.

-- A path as the log writes it: `~` for the home folder.
CREATE MACRO log_form(p) AS CASE
  WHEN p = getvariable('HOME') OR starts_with(p, getvariable('HOME') || '/') THEN '~' || substr(p, length(getvariable('HOME')) + 1)
  ELSE p END;

-- A path with its `.` and empty steps taken out, and a step followed by `..` (three deep at most).
CREATE MACRO tidy(p) AS rtrim(regexp_replace(regexp_replace(regexp_replace(regexp_replace(p || '/', '/(\.?/)+', '/', 'g'),
  '/[^/]+/\.\./', '/'), '/[^/]+/\.\./', '/'), '/[^/]+/\.\./', '/'), '/');

-- A word of a command as a path from the folder `dir`.
CREATE MACRO resolved(word, dir) AS tidy(CASE WHEN left(word, 1) IN ('/', '~') THEN log_form(word) ELSE log_form(dir) || '/' || word END);

CREATE MACRO brain() AS log_form(rtrim(getvariable('ATLAS_BRAIN_PATH'), '/'));

-- The path relative to the brain, `.` for the brain itself, NULL outside it.
CREATE MACRO note(p) AS CASE WHEN p = brain() THEN '.' WHEN starts_with(p, brain() || '/') THEN substr(p, length(brain()) + 2) END;

-- The value of a `key=value` word, NULL when there is none.
CREATE MACRO opt(a, key) AS regexp_extract(list_filter(a, lambda w: starts_with(w, key || '='))[1], '^[^=]*=(.*)$', 1);

-- The operands of a command: its words that are no option and no option's value.
CREATE MACRO operands(a, valued) AS list_filter(a, lambda w, i: (NOT starts_with(w, '-') OR w = '-') AND NOT (i > 1 AND list_contains(valued, a[i - 1])));

CREATE VIEW lookups AS
WITH steps AS (
  SELECT *, CASE WHEN name = 'git' AND args[1] = 'grep' THEN 'grep' ELSE name END AS prog,
         CASE WHEN name = 'git' AND args[1] = 'grep' THEN args[2:] ELSE args END AS a,
         note(resolved('.', dir)) IS NOT NULL AS here
  FROM main.commands WHERE getvariable('ATLAS_BRAIN_PATH') IS NOT NULL
), search AS (
  SELECT *, CASE WHEN list_contains(a, '-e') THEN a[list_position(a, '-e') + 1]
                 WHEN list_contains(a, '--regexp') THEN a[list_position(a, '--regexp') + 1] END AS e,
         operands(a, ['-e', '--regexp', '-f', '-g', '-m', '-A', '-B', '-C', '-t', '--glob', '--type']) AS ops,
         list_filter(a, lambda w, i: i > 1 AND list_contains(['-name', '-iname', '-path'], a[i - 1]))[1] AS named
  FROM steps WHERE prog IN ('grep', 'egrep', 'fgrep', 'rg', 'ag', 'ack', 'find', 'fd')
), searched AS (
  SELECT *,
         CASE WHEN prog = 'find' THEN named WHEN prog = 'fd' THEN coalesce(named, ops[1]) ELSE coalesce(e, ops[1]) END AS pattern,
         CASE WHEN prog = 'find' THEN list_filter(a, lambda w: NOT starts_with(w, '-'))[1:1] WHEN e IS NOT NULL THEN ops ELSE ops[2:] END AS targets,
         piped AND prog IN ('grep', 'egrep', 'fgrep', 'rg', 'ag', 'ack')
           AND NOT (prog LIKE '%grep' AND len(list_filter(a, lambda w: w = '--recursive' OR regexp_matches(w, '^-[^-]*[rR]'))) > 0) AS from_pipe
  FROM search
), qmd AS (
  SELECT *, a[1] AS sub, operands(a[2:], ['-n', '-c', '--format', '--collection', '--min-score'])[1] AS op,
         list_concat(list_filter(a, lambda w, i: i > 1 AND a[i - 1] IN ('-c', '--collection')),
                     list_transform(list_filter(a, lambda w: starts_with(w, '--collection=')), lambda w: substr(w, 14))) AS named
  FROM steps
  WHERE (program = getvariable('ATLAS_QMD_CMD') OR ((name = 'qmd' OR regexp_matches(program, '^\$\{?\w+\}?$')) AND here))
    AND a[1] IN ('query', 'search', 'vsearch', 'get')
), obsidian AS (
  SELECT *, list_filter(a, lambda w: NOT contains(w, '=') AND NOT starts_with(w, '-'))[1] AS sub
  FROM steps
  WHERE (program = getvariable('ATLAS_OBSIDIAN_CMD') OR lower(name) = 'obsidian')
    AND opt(a, 'vault') = regexp_extract(brain(), '[^/]+$')
), found AS (
  SELECT ts, machine, agent, session, repo, tool, tool_use_id, in_subagent, agent_type, n, 'grep' AS kind, prog AS via_program,
         pattern AS query, NULL::VARCHAR[] AS paths, out_lines AS hits, "exit"
  FROM searched
  WHERE pattern IS NOT NULL
    AND CASE WHEN len(targets) > 0 THEN len(list_filter(targets, lambda t: note(resolved(t, dir)) IS NOT NULL)) > 0 ELSE NOT from_pipe AND here END
  UNION ALL
  SELECT ts, machine, agent, session, repo, tool, tool_use_id, in_subagent, agent_type, n, 'read', prog, NULL,
         list_filter(list_transform(list_filter(list_concat(a, [input]), lambda w: ends_with(w, '.md') AND NOT starts_with(w, '-')),
                                    lambda w: note(resolved(w, dir))), lambda p: p IS NOT NULL), out_lines, "exit"
  FROM steps
  WHERE prog IN ('cat', 'sed', 'head', 'tail', 'less', 'more', 'bat', 'nl', 'awk', 'wc')
    AND NOT list_contains(a, '-i') AND NOT list_contains(a, '--in-place')
  UNION ALL
  SELECT ts, machine, agent, session, repo, tool, tool_use_id, in_subagent, agent_type, n, 'read', 'qmd', NULL,
         [CASE WHEN starts_with(op, 'qmd://') THEN note(brain() || '/' || regexp_extract(regexp_replace(op, ':\d+$', ''), '^qmd://[^/]+/(.*)$', 1))
               ELSE note(resolved(regexp_replace(op, ':\d+$', ''), dir)) END], out_lines, "exit"
  FROM qmd WHERE sub = 'get' AND NOT starts_with(op, '#')
  UNION ALL
  SELECT ts, machine, agent, session, repo, tool, tool_use_id, in_subagent, agent_type, n, CASE WHEN sub = 'search' THEN 'qmd_search' ELSE 'qmd_query' END,
         'qmd', replace(coalesce(op, ''), '\n', chr(10)), NULL, out_lines, "exit"
  FROM qmd WHERE sub <> 'get' AND len(named) > 0 AND len(list_filter(named, lambda c: c <> regexp_extract(brain(), '[^/]+$'))) = 0
  UNION ALL
  SELECT ts, machine, agent, session, repo, tool, tool_use_id, in_subagent, agent_type, n, CASE WHEN sub = 'read' THEN 'read' ELSE 'obsidian' END,
         'obsidian ' || sub, coalesce(nullif(opt(a, 'query'), ''), nullif(opt(a, 'name'), '')),
         CASE WHEN opt(a, 'path') <> '' THEN [note(resolved(opt(a, 'path'), dir))]
              WHEN opt(a, 'file') <> '' THEN [note(brain() || '/' || opt(a, 'file') || CASE WHEN ends_with(opt(a, 'file'), '.md') THEN '' ELSE '.md' END)] END,
         out_lines, "exit"
  FROM obsidian WHERE sub IN ('search', 'search:context', 'backlinks', 'links', 'tags', 'tag', 'read', 'files', 'outline')
  UNION ALL
  SELECT ts, machine, agent, session, repo, tool, tool_use_id, in_subagent, agent_type, 1, 'read', tool, NULL, [note(resolved(path, cwd))], NULL, NULL
  FROM main.tool_calls
  WHERE tool_class = 'read' AND ends_with(path, '.md') AND note(resolved(path, cwd)) IS NOT NULL AND getvariable('ATLAS_BRAIN_PATH') IS NOT NULL
  UNION ALL
  SELECT ts, machine, agent, session, repo, tool, tool_use_id, in_subagent, agent_type, 1, 'grep', tool, coalesce(args->>'pattern', ''), NULL, NULL, NULL
  FROM main.tool_calls
  WHERE tool_class = 'search' AND note(resolved(coalesce(nullif(path, ''), cwd), cwd)) IS NOT NULL AND getvariable('ATLAS_BRAIN_PATH') IS NOT NULL
)
SELECT ts, machine, agent, session, repo, tool AS via, tool_use_id, in_subagent, agent_type, n, kind, via_program AS tool, query,
       CASE WHEN kind = 'read' THEN list_filter(paths, lambda p: p IS NOT NULL) ELSE paths END AS paths, hits, "exit"
FROM found
WHERE kind <> 'read' OR len(list_filter(paths, lambda p: p IS NOT NULL)) > 0 OR via_program LIKE 'obsidian%';
