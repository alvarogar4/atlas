# Workflow: Search & Recall

## Search

**Purpose**: Find the note or notes a request is about.

### Setup

Run **Brain** from SKILL.md.

### Process

1. Pick the tool by the kind of request and search directly. The routing table is in `reference/search-tools.md` (the only copy: read it before the first search of a session). The commands are in `reference/qmd.md`, `reference/obsidian.md` and, for grep, `reference/search-tools.md`.

   Read the top 3 to 5 results. If none fits, rephrase once, then fall back to grep.

2. For a broad request ("everything about X", many folders), run the searches yourself: QMD first when it is available, then grep for the exact terms and the `related:` references, `find` for the file names (`find "{BRAIN_PATH}" -iname '*{term}*' -not -path '*/.*'`: grep does not see names), then the links inside what you found. A brain-wide search also covers the projects that live outside the brain: list the `ATLAS_PATH_<NAME>` keys as the **Project** section of SKILL.md shows, and search each folder whose project has no `{BRAIN_PATH}/projects/<name>/` folder the same way. When the request names a period ("this month", "since March"), keep only the files modified in it (`find ... -newermt "{day before the first day} 23:59:59" ! -newermt "{last day} 23:59:59"`: macOS `/usr/bin/find` compares whole seconds, so these bounds keep a file saved at midnight in the period that starts then; GNU find and bfs, which Claude Code's shell runs as `find`, compare fractions of a second, so a file saved after 23:59:59 and before midnight lands in the period that starts at that midnight: when that matters, check the candidates from the adjacent period with `stat`). Group the paths by PARA folder, active work first: `projects/`, `areas/`, `resources/`, `inbox/`, then `archives/`. If the request is scoped to one folder (one project, one client), drop every path outside it.

3. Return the results to the user, with paths relative to the brain root:

```
Found N relevant notes:
[title](path) - one-line summary
```

If no results: "No notes found for '{query}'. Want me to capture something about this topic?"

---

## Recall

**Purpose**: answer "what do I know about X" from the notes, with sources.

### Setup

Run **Brain** from SKILL.md.

### Process

1. **Locate.** Search as in Search above (steps 1 and 2) and list the candidate files with their dates.
2. **Read.**
   - Up to about 10 files: read them yourself, and follow their `related` links one step, with the same folder limit the subagent below gets.
   - More than that: start one general-purpose subagent. Give it the topic, the brain root, the absolute paths of the candidates, and the absolute paths of this skill's `reference/search-tools.md`, `reference/qmd.md` and `reference/obsidian.md` (this skill's folder is the one its SKILL.md was loaded from), so it can widen the search the same way. Give it the results of the QMD and Obsidian checks as well (run them first if Locate did not), since it cannot read the Atlas config: the `ATLAS_QMD_CMD` path, the collections inside the brain and whether vectors are embedded, or "QMD: not available"; the Obsidian command and the vault name, or "Obsidian CLI: not available". Tell it to use those values and not to look for the config. Give it the scope too, as absolute paths: the project root when the recall is about one project (or "none"), and the only folders it may read, which are the folder the request is scoped to (one project, one client) or else the brain root and the external project roots of step 1. Tell it that those three method files are the one exception: it may read them although they sit outside those folders. Tell it to read every file, to follow `related` links one step and only when the link stays inside those folders, to describe only what the notes say, and to return for each file a one-line summary, the key points with their path, the connections between files and a timeline when dates matter. It must not create or change files and must not suggest improvements. If the task has a project that declares an external knowledge source, name the source and tell it to query that too.
3. **Verify and answer.** Read the 3 to 5 most relevant files yourself, whatever step 2 did, and keep to the same folders: a link that leads out of the scope is not opened by you either. Then present: the sources (paths relative to the brain root), the key points with their source, the connections, how the thinking changed over time, and what the notes do not cover.
