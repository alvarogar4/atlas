# Workflow: Search & recall

Search finds the notes a request is about; Recall answers "what do I know about X" from them, with sources. Run **Brain** from SKILL.md first.

## Search

1. Pick the tool by the request (SKILL.md → Finding notes). Read the top 3 to 5 results; if none fits, rephrase once, then fall back to grep.
2. For a broad request ("everything about X", many folders), run the searches yourself: QMD when available, grep for the exact terms and the `related:` references, `find` for file names, then the links inside what you found.
   - A brain-wide search also covers projects outside the brain: list the `ATLAS_PATH_<NAME>` keys as **Project** in SKILL.md shows, and search each folder whose project has no `{BRAIN_PATH}/projects/<name>/` folder.
   - A request that names a period ("this month", "since March") keeps only files modified in it: `find ... -newermt "{day before the first day} 23:59:59" ! -newermt "{last day} 23:59:59"`. find compares fractions of a second, so when it matters, check the files near a bound with `stat`.
   - Group the paths by PARA folder, active work first: `projects/`, `areas/`, `resources/`, `inbox/`, `archives/`. A request scoped to one folder (one project, one client) drops every path outside it.
3. Return the results under "Found N relevant notes:", one `[title](path) - one-line summary` line each, paths relative to the brain root. With none: "No notes found for '{query}'. Want me to capture something about this topic?"

## Recall

1. **Locate.** Search as in steps 1 and 2 above and list the candidate files with their dates.
2. **Read.**
   - Up to about 10 files: read them yourself and follow their `related` links one step, inside the same folders a subagent would get.
   - More: start one general-purpose subagent. It cannot read the Atlas config, so give it, as absolute paths and values:
     - the topic, the brain root and the candidates;
     - the table from SKILL.md → Finding notes, copied into the prompt, and this skill's `reference/qmd.md` and `reference/obsidian.md`, so it can widen the search the same way;
     - the results of the QMD and Obsidian checks (run them first if Locate did not): the `ATLAS_QMD_CMD` path, the collections inside the brain and whether vectors are embedded, or "QMD: not available"; the Obsidian command and vault name, or "Obsidian CLI: not available";
     - the only folders it may read, the two method files aside: the folder the request is scoped to, or else the brain root and the external project roots of Search step 2; and the project root when the recall is about one project (or "none");
     - the external knowledge source, when the task's project declares one.

     Tell it to read every file, follow `related` links one step and only inside those folders, report only what the notes say, and return per file a one-line summary, the key points with their path, the connections between files and a timeline when dates matter. It creates or changes no file.
3. **Answer.** When a subagent did the reading, read the 3 to 5 most relevant files yourself before you answer. Either way, stay inside the same folders: a link out of the scope stays closed for you too. Present the sources (paths relative to the brain root), the key points with their source, the connections, how the thinking changed over time, and what the notes do not cover.
