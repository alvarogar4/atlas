# Workflow: Review
`{SKILL_DIR}` in this file is the `memory-review` skill's folder: the parent of this file's `workflows/` folder, whichever skill sent you here. That skill's SKILL.md gives the real path.

**Purpose**: go through memory files and instruction files with the user and apply only what they approve. Steps 1 to 3 only read. Step 4 is the only one that writes, and it writes approved items only.

Run **Brain** from SKILL.md. Read `reference/verdicts.md` before step 3: it holds the verdicts, the placement table and the findings.

### 1. Take the inventory

```bash
uv run --no-project --quiet python -I "{SKILL_DIR}/tools/inventory.py"
```

- **The user named the paths to review** (a folder, a file, a repository): the review is restricted to them. Run the inventory with `--only` and one option per path: `--memory DIR` for a folder of memory files, `--file PATH` for an instruction or rules file or a folder of them, `--repo DIR` for a repository. Keep `--only` on every later run of this conversation, and open no memory or instruction file outside those paths.
- **Otherwise** run it plain. The default scope is the global instruction files and rules, the instruction files of the repository you are in, and the memory of the current project (`reference/layout.md`).
- Memory that lives somewhere else (a memory folder that was moved, a subagent's memory, another agent's store) is not found by itself. When the user mentions one, ask for the folder and add it with `--memory DIR`.
- Rules read on demand are not found by themselves either. When the global instruction file points at a rules folder, or the brain has a `.rules/` folder, add that folder with `--file DIR`: only then does a memory that repeats one of those rules show up as a duplicate.

Give the user a summary, not the raw output: the files with their size, what every session starts with, the findings in one line each, and the other projects that have memory. When the table says the current project's memory was not found, show the project names it lists and ask which one belongs to this folder. Do not guess.

### 2. Agree the scope

Ask one question: what to review. Offer the choices the inventory supports and name the default.

| Scope | How |
| --- | --- |
| The current project's memory and the global instruction file (the default) | The plain inventory. Review those files only |
| Everything the inventory found | The plain inventory |
| The instruction and rules files only | The plain inventory. Review those files only |
| One more project's memory | Add `--project NAME` |
| Every project's memory, to find the same fact saved in several projects | Add `--project all` |
| Another repository's instruction files | Add `--repo DIR` |

**Stop and wait.** Skip the question when the request already says what to review: state the scope in one line and go on.

### 3. Review in batches

1. **Read.** Run the inventory again for the agreed scope with `--json`. It gives each entry's id, lines and flags. Then read every file in scope whole: the inventory's quote is only an entry's first line.
2. **Report the findings about the files** before any item: the list is in `reference/verdicts.md` → Findings about the files. A finding that calls for a change becomes an item in a batch like any other.
3. **Gather evidence for each item**, cheapest first, and stop as soon as the verdict is clear. None of these sources is required: use what is there.
   - The inventory's flags: a path that does not exist (`refs`), the same text elsewhere (`same`), nearly the same words elsewhere (`similar`), an index line that never loads (`loaded` is false).
   - The thing the item names: does the path, command, tool, setting or skill still exist, has the date passed, does the claim still hold in the file it points at.
   - Whether something else already says it: search the instruction files, the rules files and the installed skills for the same rule, and check whether the tool already behaves that way by default.
   - Git history, for a file in a repository: `git -C <repo> log --follow --format='%as %s' -- <file>` shows how often it changes, and `git -C <repo> log -S'<a few words of the item>' --format='%as %s' -- <file>` shows when a line arrived.
   - Feedback entries, when the `feedback` skill of this plugin is set up: `uv run --no-project --quiet python -I "{SKILL_DIR}/../feedback/tools/feedback.py" list --json`. It only reads (it asks GitHub for open issues when it can). Two or more entries about the same behavior mean a correction that keeps coming back.
   - The session log, when it is on: load the `analytics` skill and ask it what the item depends on, such as whether the skill a memory talks about is ever loaded, or whether the error it warns about still happens.

   With no evidence either way, say so. Then the verdict is Keep or Ask, never Delete.
4. **Present one batch** of five to ten items, the ones you are most sure of first. One item looks like this:

   ```
   m-3f2a · Fix · {file as the inventory shows it}:{line}
   > {the item's first line, as the inventory quotes it}
   Why: {the reason and the evidence, one or two lines}
   Proposed: {the new text | where it goes and why there | which copy stays}
   ```

   Keep verdicts need no "Proposed" line and can share one line each. An Ask item is one question with your default. Quote an item that holds a secret the way the inventory does, with the value removed.
5. End the batch with what the user can answer: approve all, approve some by id, change a verdict, or say no to an item. **Stop and wait.**
6. Do what the answer says and no more. Approved items go to step 4 now. A changed verdict replaces yours. A "no" is final for this run. An item the answer does not mention is not approved: leave it, and list it as open in the report.
7. After step 4, show the next batch. When no item is left, go to step 5.

### 4. Apply what was approved

Before the first change of the run, make the run's backup folder and keep its path:

```bash
uv run --no-project --quiet python -I "{SKILL_DIR}/tools/backup.py" start
```

Then, for each approved item, one at a time:

1. **Check the item is still what was approved.** Run the inventory with `--json` again and find the id. An id is made from the entry's text, so if the id is gone, or its quote is not the one the user saw, the text changed after they approved it. Show the item again instead of applying a stale approval.
2. **Name the real file.** When the inventory shows a `real` path or other paths for the same file, say which file changes and which paths point at it.
3. **Copy every file the change touches**, the destination of a promotion included, before you touch it:

   ```bash
   uv run --no-project --quiet python -I "{SKILL_DIR}/tools/backup.py" save "{RUN_DIR}" "{FILE}"
   ```

   Go on only when the line starts with `saved:`, `kept:` (the file already has its copy from before this run) or `new:` (the file does not exist yet). On `NOT SAVED:` leave the file alone and tell the user.
4. **Make the change**, and nothing next to it:
   - **Fix**: replace the entry's lines with the approved text.
   - **Delete**: remove the entry's lines. A memory that has its own file goes together with its line in `MEMORY.md`, in the same change.
   - **Merge**: put the approved text in the copy that stays, then remove the others.
   - **Promote**: write the destination first, check that it is there, then remove the source. The item ends up in one place.
5. **Show the diff**: `diff -u "{the copy}" "{FILE}"`. For a new file show its content; for a removed file say that it is gone and where its copy is. An item the inventory flags as a secret is handled without its value: replace its lines by their numbers instead of matching the old text, show no diff (it would print the old value), show the new line only, and say that the old one was removed.

Where a promotion writes:

- **An instruction or rules file in a git repository**: edit it and stop. Leave the commit to the user unless they ask for it, and follow that repository's own rules for branches and reviews.
- **The brain**: save through `atlas-core:second-brain` and its **Brain** rules, which also say how a brain in git is committed. With no brain, do not offer this destination.
- **A rules file**: the folder the placement table names. A new rules file gets one row in the global instruction file that says when to read it. That row is part of the approved change: show it with the proposal.
- **A skill of the user's own**: ask where their agent loads personal skills from if you do not know. Write the smallest skill that holds the procedure.
- **A skill of a plugin**: do not edit it. Load the `feedback` skill and save the item as an observation about that plugin. The memory stays where it is until that change ships, because it is the only live copy of the rule: list it as open in the report.

After the batch, run the inventory once more with the same options and `--entries`, and compare it with the run before. Every entry you did not change has the id it had, the changed ones are gone or have new ids, and no finding appeared that your change caused, such as an index line whose file is gone.

### 5. Report

```
Memory review: {scope}
Changed ({n}): {id} {verdict} → {what changed and in which real file}
Kept ({n}): {ids, or a count per file}
Declined ({n}): {ids}
Still open ({n}): {id}: {what it waits for}
Findings: {each finding about the files, and what was done about it}
Backups: {RUN_DIR}
Check next session: {what to verify}
```

- **Backups**: give the folder. Its `manifest.jsonl` lists each real file and its copy, and one file goes back with `cp -p "{copy}" "{real file}"`. A file listed as new is undone by deleting it. Say that the copies hold the files as they were, so they deserve the same care, and that the user decides when to delete the folder.
- **Check next session**: name what proves the change worked. A promoted rule loads where it should (in a new session, ask what the agent knows about the topic). `MEMORY.md` is under its limit (run the inventory). A rules file is reached from the row that points at it.
- Files in a git repository that you changed and did not commit: list them.

## Deep pass over transcripts

Only when the user asks for it and names the folder. It looks for one thing: something the user had to explain or correct in several sessions that no memory and no instruction file holds.

1. Confirm the folder and how far back to look. Read nothing outside it.
2. Search the user's own turns for corrections and repeated explanations: search for phrases first, and open only the passages that match. Do not read sessions end to end.
3. Keep a candidate only when it shows up in two sessions or more and nothing in the inventory already says it.
4. Present each candidate like an item, with a label in place of an id (`new-1`), a one-line quote, the sessions it was seen in as a count, the proposed text and where it belongs by the placement table. **Stop and wait.**
5. Apply an approved candidate as in step 4. Copy no transcript text into any file beyond the approved text.

Without transcripts, the same question has two cheaper answers, and both are part of step 3: repeated corrections in the feedback entries, and the same or nearly the same memory in several projects (`--project all`).

## Error handling

- **The inventory finds no file**: say which scope it looked in, and ask where the agent's memory and instruction files are kept.
- **A file could not be read, or is not a regular file**: the inventory says so. Tell the user, skip it, and list it in the report.
- **`uv` is not installed**: stop and say that the tools need it. Do not start the tools another way.
- **The backup folder is refused** (it would sit inside a git repository, or the config file cannot be read): show the message and make no change until the user fixes it.
- **The user stops in the middle**: report what was applied so far and where the copies are.
