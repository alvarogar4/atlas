# .compound

This folder is used by [atlas-compound](https://github.com/alvarogar4/atlas/tree/main/plugins/atlas-compound), the improvement loop for agent plugins. Install it with `claude plugin install atlas-compound --marketplace alvarogar4/atlas`.

- `views/`: SQL views about this plugin (`*.sql`), loaded by the `analytics` skill when a configured checkout lists this plugin.
- `evals/`: the plugin's eval suites and cases, one folder per case for `claude plugin eval`. The retrieval suites declare QMD and the Obsidian CLI in `tools`, so the graders know their commands.
- `tools/`: the check of the views over invented calls: `bun test` in that folder (it needs the DuckDB CLI).

Nothing private is kept here. Feedback entries, transcripts and full eval results stay on each user's machine.

## Lookups

`atlas_core.lookups` shows how agents look things up, from the session log: one row per tool call and `kind` of search or read in it (`qmd_query`, `qmd_search`, `obsidian`, `grep`, `read`), with the call's `command`, `path`, `ok` and `exit`.

It is an estimate, read from the text of each command: a command inside quotes or a here-document counts, and a shell read counts when it names a `.md` file. The view knows no folder. `about` joins the working folder, the command, the path and the pattern: filter it for your notes folder, as below with `my-notes`.

How do agents search my notes, per day?

```sql
SELECT CAST(ts AS DATE) AS day, agent, kind, count(*) AS calls, count(DISTINCT session) AS sessions
FROM atlas_core.lookups
WHERE contains(about, '/my-notes')
GROUP BY ALL
ORDER BY day DESC, agent, calls DESC;
```

Which searches found nothing? (`grep` and `rg` exit with 1; a call that chains commands has the exit status of the last.)

```sql
SELECT command, count(*) AS times, max(ts) AS last_seen
FROM atlas_core.lookups
WHERE kind = 'grep' AND "exit" = 1 AND contains(about, '/my-notes')
GROUP BY ALL
ORDER BY times DESC, last_seen DESC
LIMIT 20;
```
