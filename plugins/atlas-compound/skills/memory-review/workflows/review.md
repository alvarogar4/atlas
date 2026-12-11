# Workflow: Review

`{SKILL_DIR}` is the `memory-review` skill's folder: its SKILL.md gives the path. `{BUN}` is `bun --no-env-file --config=/dev/null`. Steps 1 to 3 only read; step 4 writes approved items only. Run **Brain** from SKILL.md, and read `reference/verdicts.md` before step 3.

### 1. Take the inventory

Run `{BUN} "{SKILL_DIR}/tools/inventory.ts"`: plain for the default scope (`reference/layout.md`), or, when the user named paths, with `--only` and one `--memory DIR`, `--file PATH` or `--repo DIR` per path. Keep `--only` on every later run, and ask before you open anything outside those paths, evidence included. Add memory kept elsewhere with `--memory DIR` (ask where), and a rules folder the global instruction file points at, or the brain's `.rules/`, with `--file DIR`, so memories that repeat a rule show as duplicates (in a restricted review, ask first).

Summarize the files with their size, what every session starts with, one line per finding, and the other projects that have memory. When the current project's memory was not found, show the project names the inventory lists and ask which is this folder's.

### 2. Agree the scope

Ask what to review: the current project's memory and the global instruction file (the default), everything found, the instruction and rules files only, another project's memory (`--project NAME`), every project's memory (`--project all`), or another repository's instruction files (`--repo DIR`). **Stop and wait.** When the request already says, state the scope in one line and go on.

### 3. Review in batches

1. **Read.** Run the inventory for the scope with `--json`, and the same options on every run from here: ids and hashes compare only between such runs. Keep each file's `sha256` and the entries for step 4. Read every file in scope whole.
2. **Report the findings about the files** first (`reference/verdicts.md`). One that calls for a change becomes an item.
3. **Gather evidence**, cheapest first, until the verdict is clear: the inventory's flags (`refs`, `same`, `similar`, `loaded` at `partly` or `no`), whether what the item names still exists, whether a rule, a skill or a tool's default covers it, git history, feedback entries (`{BUN} "{SKILL_DIR}/../feedback/tools/feedback.ts" list --json --local`: two or more about one behavior are a correction that keeps coming back), and the session log through the `analytics` skill. In a restricted review, ask before using a source outside the named paths.
4. **Present one batch** of five to ten items, the surest first:

   ```
   m-3f2a9c · Fix · {file as the inventory shows it}:{line}
   > {the item's first line, as the inventory quotes it}
   Why: {the reason and the evidence, one or two lines}
   Proposed: {the new text | where it goes and why there | which copy stays}
   Also changes: {id} · {file}:{line} > {that entry's quote}
   ```

   A Keep takes one line; an Ask is one question with your default. Quote a secret as `[redacted]`. "Also changes" lists every other entry or file the change touches: a deleted memory's `MEMORY.md` line, each copy a Merge rewrites or removes, the file a Promote writes and whether it exists yet.
5. Offer: approve all, approve some by id, change a verdict, or say no to an item. **Stop and wait.**
6. Do what the answer says and no more: approved items go to step 4 now, a changed verdict replaces yours, and an item it does not mention stays open. Then show the next batch, or go to step 5.

### 4. Apply what was approved

Before the first change, run `{BUN} "{SKILL_DIR}/tools/backup.ts" start` and keep the folder it prints as `{RUN_DIR}`. Then, one approved item at a time:

1. **Check that nothing moved.** Run the inventory with the same options and `--json`. For the item and each entry under "Also changes", the file's `sha256` is the one you hold (from step 3.1, or the `sha256 now` of your last change to it), the id is there with the `section` and `quote` the user saw, and a file the change creates still does not exist. If any fails, apply nothing: show the item as it reads now, say what changed, and **Stop and wait.** A change goes once, to the real file the inventory names.
2. **Copy every file the change touches** right before you touch it, a promotion's destination included, even one copied earlier in this run:

   ```bash
   {BUN} "{SKILL_DIR}/tools/backup.ts" save "{RUN_DIR}" --expect {SHA256} "{FILE}"
   ```

   For a file the change creates, pass `--expect absent` (make a missing folder first). Go on only on `saved:`, `kept:` or `new:`. On `NOT SAVED:` leave the file alone and tell the user; when it says the file is not the one approved, show the item as it reads now and **Stop and wait.**
3. **Make the change right after the copy**, and nothing beside it:
   - **Fix**: replace the entry's lines with the approved text.
   - **Delete**: remove the entry's lines; a memory with its own file goes with its `MEMORY.md` line, in one change.
   - **Merge** or **Promote**: write the approved text where it stays, check it is there, then remove the others or the source.
   - **A `secret` item**: replace its lines by the line numbers from step 4.1, not by matching the old text, and say the line was removed without quoting it.
4. **Show the change** with `{BUN} "{SKILL_DIR}/tools/backup.ts" diff "{RUN_DIR}" "{FILE}"` for each file, output as it is. When it gives only line numbers (a file that holds or held a secret, or is not UTF-8), describe the change in your own words. Never run `diff` yourself or print the file. Keep its `sha256 now` for the next item in that file.

Where a promotion writes (the placement table of `reference/verdicts.md`):

- **A file in a git repository**: edit it; commit only when the user asks, by that repository's rules.
- **The brain**: through `atlas-core:second-brain` and its **Brain** rules. If they push the brain to a remote, name it in the proposal: the text leaves this computer.
- **A new rules file**: plus a row in the global instruction file saying when to read it, shown under "Also changes".
- **A skill of the user's own**: ask where their agent loads personal skills if you do not know, and write the smallest skill that holds the procedure.
- **A plugin's skill**: never edit it. Save the item with the `feedback` skill and keep the memory, the only live copy, open until that change ships.

After the batch, run the inventory with the same options and `--entries`: unchanged entries keep their ids (a numbered copy moves up when the one before it goes). A finding your change caused, such as an index line whose file is gone, is a new item: propose it and **Stop and wait.**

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

Give the restore lines exactly as `{BUN} "{SKILL_DIR}/tools/backup.ts" undo "{RUN_DIR}"` prints them (it runs nothing), never your own; `# NO COMMAND:` marks a file whose path reads as a secret: give the manifest it names. The copies hold the old files and deserve the same care; the user decides when to delete them. "Check next session" says what proves the change worked, such as a promoted rule loading where it should. List the files in a git repository you changed and did not commit.

## Deep pass over transcripts

Only when the user asks and names the folder: it looks for what the user explained or corrected in several sessions that no memory or instruction file holds. Confirm the folder and how far back, and read nothing outside it.

1. Search the user's own turns for corrections and repeated explanations by phrase, and open only the matches, never whole sessions.
2. Keep a candidate seen in two sessions or more that nothing in the inventory already says.
3. Run the inventory with the same options plus `--file <destination>` and keep the destination's `sha256`, or note it does not exist. Present each candidate as an item labeled `new-1` and so on, with a one-line quote, the number of sessions, the text and its place. **Stop and wait.**
4. For an approved candidate, check the destination still has that hash (or still does not exist) and no entry there says the same, then follow steps 4.2 to 4.4 with that hash (or `--expect absent`), writing the approved text only. When a check fails, show the candidate again and **Stop and wait.** No other transcript text goes into any file.

## When something fails

- **No file found**: say which scope was searched and ask where the files are kept.
- **Bun is not installed**: stop and say the tools need it; do not start them another way.
- **The backup folder is refused**: show the message and change nothing until it is fixed.
- **`NOT COMPARED:`** from `backup.ts diff`: say so, do not show the change another way, and save the file again before its next change.
- **The user stops midway**: report what was applied and where the copies are.
