# Workflow: Search and recall

Run **Brain** from SKILL.md first. Show paths relative to the brain root.

## Search

Finds the note or notes a request is about.

1. **Pick the tool by the kind of request and search directly.** The routing table is in `reference/search-tools.md` (the only copy: read it before the first search of a session). The commands are in `reference/qmd.md`, `reference/obsidian.md` and, for grep, `reference/search-tools.md`. Read the top 3 to 5 results. If none fits, rephrase once, then fall back to grep.
2. **A broad request** ("everything about X", many folders): run the searches yourself.
   - QMD first when it is available, then grep for the exact terms and the `related:` references, `find` for the file names (`find "{BRAIN_PATH}" -iname '*{term}*' -not -path '*/.*'`: grep does not see names), then the links inside what you found.
   - A brain-wide search also covers the projects that live outside the brain: list the `ATLAS_PATH_<NAME>` keys as the **Project** section of SKILL.md shows, and search each folder whose project has no `{BRAIN_PATH}/projects/<name>/` folder the same way.
   - When the request names a period ("this month", "since March"), keep only the files modified in it: `find ... -newermt "{day before the first day} 23:59:59" ! -newermt "{last day} 23:59:59"`. macOS `/usr/bin/find` compares whole seconds, so a file saved at midnight stays in the period that starts then. GNU find and bfs (Claude Code's `find`) compare fractions of a second, so a file saved after 23:59:59 and before midnight lands in the next period: when that matters, check the adjacent period's candidates with `stat`.
   - Group the paths by PARA folder, active work first: `projects/`, `areas/`, `resources/`, `inbox/`, then `archives/`. If the request is scoped to one folder (one project, one client), drop every path outside it.
3. **Return the results**:

```
Found N relevant notes:
[title](path) - one-line summary
```

If no results: "No notes found for '{query}'. Want me to capture something about this topic?"

## Recall

Answers "what do I know about X" from the notes, with sources.

1. **Locate.** Search as in Search above (steps 1 and 2) and list the candidate files with their dates.
2. **Read.** Up to about 10 files: read them yourself, and follow their `related` links one step, with the same folder limit the subagent below gets. More than that: start one general-purpose subagent with:
   - the topic, the brain root and the absolute paths of the candidates;
   - the absolute paths of this skill's `reference/search-tools.md`, `reference/qmd.md` and `reference/obsidian.md` (this skill's folder is the one its SKILL.md was loaded from), so it can widen the search the same way. They are the one exception to its scope: it may read them although they sit outside it;
   - the results of the QMD and Obsidian checks (run them first if Locate did not), since it cannot read the Atlas config: the `ATLAS_QMD_CMD` path, the collections inside the brain and whether vectors are embedded, or "QMD: not available"; the Obsidian command and the vault name, or "Obsidian CLI: not available". Tell it to use those values and not to look for the config;
   - the scope, as absolute paths: the project root when the recall is about one project (or "none"), and the only folders it may read, which are the folder the request is scoped to (one project, one client) or else the brain root and the external project roots of Search step 2;
   - the project's external knowledge source to query too, by name, if the task has a project that declares one;
   - its task: read every file, follow `related` links one step and only when the link stays inside those folders, describe only what the notes say, and return for each file a one-line summary, the key points with their path, the connections between files and a timeline when dates matter. It must not create or change files and must not suggest improvements.
3. **Verify and answer.** Read the 3 to 5 most relevant files yourself, whatever step 2 did, and keep to the same folders: a link that leads out of the scope is not opened by you either. Then present: the sources (paths relative to the brain root), the key points with their source, the connections, how the thinking changed over time, and what the notes do not cover.
