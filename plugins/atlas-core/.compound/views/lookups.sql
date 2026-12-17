-- How agents look things up: one row per tool call and kind of search or read in it. `kind` is read
-- from the text of the call (a command that starts the program, at the line's start or after ; & | ( or
-- a new line), so it is an estimate: a quoted command counts, and a program named by a variable counts
-- only for `query` and after `vault=`. The view knows no folder: filter `about` for yours (../README.md, "Lookups").
CREATE VIEW lookups AS
WITH calls AS (
  SELECT *, concat_ws(' ', cwd, command, path, args->>'pattern') AS about,
         '(?:^|[;&|(\n])\s*(?:\w+=\S*\s+|(?:do|then|env|command)\s+)*["'']?(?:[^\s;&|("'']*/)?' AS start
  FROM main.tool_calls
  WHERE tool_class IN ('shell', 'read', 'search')
), kinds AS (
  SELECT *, CASE tool_class WHEN 'read' THEN ['read'] WHEN 'search' THEN ['grep'] ELSE list_filter([
    CASE WHEN regexp_matches(command, start || '(?:\w*qmd|\$\{?\w+\}?)["'']?\s+(?:query|vsearch)\s') THEN 'qmd_query' END,
    CASE WHEN regexp_matches(command, start || '\w*qmd["'']?\s+search\s') THEN 'qmd_search' END,
    CASE WHEN regexp_matches(command, '(?i)' || start || '(?:obsidian["'']?\s+(?:vault=\S+\s+)?|\$\{?\w+\}?["'']?\s+vault=\S+\s+)(?:search|backlinks|links|tags?|read|files|outline)\b') THEN 'obsidian' END,
    CASE WHEN regexp_matches(command, start || '(?:(?:e|f)?grep|rg|ag|ack|fd|git\s+grep)\s|\bfind\s[^;&|]*\s-i?name\s') THEN 'grep' END,
    CASE WHEN regexp_matches(command, start || '(?:(?:cat|head|tail|less|bat|nl|sed\s+-n)\s[^;&|]*\.md\b|\w*qmd["'']?\s+get\s)') THEN 'read' END
  ], lambda k: k IS NOT NULL) END AS kinds
  FROM calls
)
SELECT ts, machine, agent, session, repo, cwd, tool, tool_use_id, in_subagent, agent_type, unnest(kinds) AS kind, command, path, about, ok, "exit"
FROM kinds;
