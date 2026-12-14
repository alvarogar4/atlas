# .compound

This folder is used by [atlas-compound](https://github.com/alvarogar4/atlas/tree/main/plugins/atlas-compound), the improvement loop for agent plugins. Install it with `claude plugin install atlas-compound --marketplace alvarogar4/atlas`.

- `views/`: SQL views about this plugin (`*.sql`), loaded by the `analytics` skill when a configured checkout lists this plugin.
- `evals/`: the plugin's eval suites and cases, one folder per case for `claude plugin eval`. The retrieval suites declare QMD and the Obsidian CLI in `tools`, so the graders know their commands.
- `tools/`: scripts that work on the views' rows. `bun test` in that folder checks them and the views (the views' checks need the DuckDB CLI).

Nothing private is kept here. Feedback entries, transcripts and full eval results stay on each user's machine.

## Brain lookups

`atlas_core.lookups` has one row per search or read of the notes folder `ATLAS_BRAIN_PATH` names, built from the shell commands of the session log (`commands`) and the read and search tools: `kind` (`qmd_query`, `qmd_search`, `grep`, `obsidian`, `read`), `tool`, `query`, `paths` (relative to the brain), and `hits` (the lines printed) and `exit` when the call's output is that one command's. It reads `ATLAS_BRAIN_PATH`, `ATLAS_QMD_CMD` and `ATLAS_OBSIDIAN_CMD` from your config (analytics passes a view only values that are paths). Without a brain path it is empty.

- **Paths.** A path counts when its text is inside the brain, after `..` steps are resolved (six deep; a path with a deeper `..` is left out). A folder reached through a link (a rules folder linked into the brain, say) is not seen, and neither is a relative path read after a `cd` in an earlier call.
- **Text searches** (grep, rg, ag, ack, `git grep`): their pattern and targets come from the log's shell parser. One counts when it searches a path in the brain, or has no target and runs from the brain. A search of the output of the command before it (`qmd status | grep Path`) does not count; a search of a file given with `<` counts when that file is in the brain.
- **QMD.** A program at `ATLAS_QMD_CMD`, or one named `qmd`, anywhere; a variable (`$Q query`) only when run from the brain. A search counts when each collection it names with `-c` is named like the brain's folder; a search with no `-c` does not count. A `get` counts for a path in the brain, or a `qmd://<collection>/<path>` whose collection is named like the brain's folder.
- **Obsidian.** A program at `ATLAS_OBSIDIAN_CMD`, or one named `obsidian` in any case (the app's own binary), with `vault=` the brain folder's name.

### Queries

Run them with the analytics skill's query tool.


#### How do agents find notes, per day and agent?

```sql
WITH l AS (
  SELECT *, kind <> 'read' AS is_search,
         lag(kind) OVER (PARTITION BY machine, agent, session ORDER BY ts, tool_use_id, n) AS previous,
         min(ts) FILTER (WHERE kind = 'read') OVER (PARTITION BY machine, agent, session) AS first_read
  FROM atlas_core.lookups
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

#### Which searches found nothing?

```sql
SELECT kind, tool, query, count(*) AS times, max(ts) AS last_seen
FROM atlas_core.lookups
WHERE kind <> 'read' AND (hits = 0 OR "exit" = 1)
GROUP BY ALL
ORDER BY times DESC, last_seen DESC
LIMIT 20;
```

#### Which notes are read most?

```sql
SELECT note, count(*) AS reads, count(DISTINCT (machine, agent, session)) AS sessions, max(ts) AS last_read
FROM (SELECT unnest(paths) AS note, machine, agent, session, ts FROM atlas_core.lookups WHERE kind = 'read')
GROUP BY ALL
ORDER BY reads DESC, note
LIMIT 20;
```

### Newer notes a session missed

`tools/newer.ts` reruns the searches of the rows it reads on stdin through QMD's read-only `query` or `search` (top 10, from the brain folder) and lists a newer note on the same topic (ranked above a note the session read after the search, or in its folder) that the session never read. It needs `ATLAS_QMD_CMD` (an absolute path) and `ATLAS_BRAIN_PATH`, and sends the logged search phrases to QMD again. Feed it this machine's rows of the last days, in order:

```bash
set -o pipefail  # a failed query fails the pipe
<query tool> --json "SELECT agent, session, CAST(ts AS VARCHAR) AS ts, kind, query, paths FROM atlas_core.lookups WHERE machine = '<tag>' AND ts >= current_date - 6 ORDER BY agent, session, ts, tool_use_id, n" \
  | bun --no-env-file --config=/dev/null tools/newer.ts [--max-queries 20] [--delay 1]
```

`--paths` of the query tool prints this machine's tag.
