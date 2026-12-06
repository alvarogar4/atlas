# Workflow: Review

`{SKILL_DIR}` is the `memory-review` skill's folder: its SKILL.md gives the path.

Steps 1 to 3 only read. Step 4 writes approved items only. Run **Brain** from SKILL.md, and read `reference/verdicts.md` before step 3.

### 1. Take the inventory

```bash
sh "{SKILL_DIR}/../setup/tools/python.sh" "{SKILL_DIR}/tools/inventory.py"
```

- **The user named paths** (a folder, a file, a repository): run it with `--only` and one option per path, `--memory DIR` for memory files, `--file PATH` for an instruction or rules file or folder, `--repo DIR` for a repository. Keep `--only` on every later run, and ask before you open anything outside those paths, evidence included.
- **Otherwise** run it plain. The default scope is the global instruction files and rules, the current repository's instruction files and the current project's memory (`reference/layout.md`).
- Memory kept elsewhere (a moved memory folder, a subagent's memory, another agent's store) is added with `--memory DIR`: ask the user for the folder. A rules folder that the global instruction file points at, or the brain's `.rules/`, is added with `--file DIR`, so that memories repeating those rules show as duplicates (in a restricted review, ask first).
- A link to a file that is not `.md` is not followed (`skipped-link`): tell the user where it leads.

Summarize: the files with their size, what every session starts with, one line per finding, and the other projects that have memory. When the current project's memory was not found, show the project names the inventory lists and ask which one is this folder's. Do not guess.

### 2. Agree the scope

Ask what to review:

| Scope | How |
| --- | --- |
| The current project's memory and the global instruction file (the default) | The plain inventory, those files only |
| Everything the inventory found | The plain inventory |
| The instruction and rules files only | The plain inventory, those files only |
| One more project's memory | `--project NAME` |
| Every project's memory, for a fact saved in several | `--project all` |
| Another repository's instruction files | `--repo DIR` |

**Stop and wait.** When the request already says what to review, state the scope in one line and go on.

### 3. Review in batches

1. **Read.** Run the inventory for the scope with `--json`, and keep the same options on every run from here: ids and hashes compare only between runs with the same options. Keep this run. Its `sha256` per file and its entries (id, lines, section, flags) are what the approvals are checked against in step 4. Then read every file in scope whole.
2. **Report the findings about the files** first (`reference/verdicts.md`). One that calls for a change becomes an item.
3. **Gather evidence for each item**, cheapest first, and stop once the verdict is clear. In a restricted review, ask before you use a source outside the named paths.
   - The inventory's flags: `refs` (a path that does not exist), `same`, `similar`, and `loaded` at `partly` or `no`.
   - The thing the item names: does the path, command, tool, setting or skill still exist, has the date passed, does the claim still hold.
   - Whether the instruction files, rules files or installed skills already say it, or the tool already does it by default.
   - Git history: `git -C <repo> log --follow --format='%as %s' -- <file>`, and `git -C <repo> log -S'<a few words of the item>' --format='%as %s' -- <file>` for when a line arrived.
   - Feedback entries, on this machine only: `sh "{SKILL_DIR}/../setup/tools/python.sh" "{SKILL_DIR}/../feedback/tools/feedback.py" list --json --local`. Two or more entries about one behavior are a correction that keeps coming back. When the command fails, go on without it.
   - The session log, when it is on: ask the `analytics` skill, for example whether the skill a memory talks about is ever loaded.

   With no evidence either way, the verdict is Keep or Ask, never Delete.
4. **Present one batch** of five to ten items, the surest first:

   ```
   m-3f2a9c · Fix · {file as the inventory shows it}:{line}
   > {the item's first line, as the inventory quotes it}
   Why: {the reason and the evidence, one or two lines}
   Proposed: {the new text | where it goes and why there | which copy stays}
   Also changes: {id} · {file}:{line} > {that entry's quote}
   ```

   Keep items need no "Proposed" line and may take one line each. An Ask item is one question with your default. Quote a secret as `[redacted]`, as the inventory does. "Also changes" has a line for every other entry or file the change touches: the `MEMORY.md` line of a deleted memory file, each copy a Merge rewrites or removes, the file a Promote writes into and whether it exists yet.
5. End with what the user can answer: approve all, approve some by id, change a verdict, or say no to an item. **Stop and wait.**
6. Do what the answer says and no more. Approved items go to step 4 now, and a changed verdict replaces yours. An item the answer does not mention is not approved: list it as open in the report.
7. After step 4, show the next batch. When none is left, go to step 5.

### 4. Apply what was approved

Before the run's first change, make its backup folder and keep its path:

```bash
sh "{SKILL_DIR}/../setup/tools/python.sh" "{SKILL_DIR}/tools/backup.py" start
```

Then, for each approved item, one at a time:

1. **Check that nothing moved.** Run the inventory with the same options and `--json`. For the item and every entry under "Also changes": the file's `sha256` is the one you hold (from step 3.1, or the `sha256 now` that step 4.5 printed after your last change to it), the id is there with the `section` and the `quote` the user saw, and a file the change creates still does not exist. When one fails, apply nothing: show the item as it reads now, say what changed, and **Stop and wait.**
2. **Name the real file** when the inventory shows a `real` path or other paths to the same file.
3. **Copy every file the change touches**, the destination of a promotion included, right before you touch it, also when it was copied earlier in this run, with the hash that step 4.1 checked:

   ```bash
   sh "{SKILL_DIR}/../setup/tools/python.sh" "{SKILL_DIR}/tools/backup.py" save "{RUN_DIR}" --expect {SHA256} "{FILE}"
   ```

   For a file the change creates, write `--expect absent`: the tool records it as new and creates it empty (make a missing folder first with `mkdir -p`, as part of the change). Go on only on a line that starts with `saved:`, `kept:` (it already holds the file as it was before the run) or `new:`. On `NOT SAVED:` leave the file alone and tell the user. When it says the file is not the one that was approved, show the item as it reads now and **Stop and wait.**
4. **Make the change right after the copy**, with nothing in between and nothing beside it:
   - **Fix**: replace the entry's lines with the approved text.
   - **Delete**: remove the entry's lines. A memory with its own file goes together with its line in `MEMORY.md`, in one change.
   - **Merge**: write the approved text into the copy that stays, check it is there, then remove the others.
   - **Promote**: write the destination, check it is there, then remove the source.
   - **A `secret` item**: replace its lines by the line numbers from step 4.1, not by matching the old text, and say the line was removed without quoting it.
5. **Show what the change did**, for each file it touched:

   ```bash
   sh "{SKILL_DIR}/../setup/tools/python.sh" "{SKILL_DIR}/tools/backup.py" diff "{RUN_DIR}" "{FILE}"
   ```

   Show the output as it is: the lines added and removed with secrets taken out, or only line numbers for a file that holds or held a secret or is not UTF-8 text, which you then describe in your own words. Never run `diff` yourself or print the file. Keep the `sha256 now` line for the next item in this file.

Where a promotion writes:

- **An instruction or rules file in a git repository**: edit it and stop. Commit only when the user asks, by that repository's rules.
- **The brain**: through `atlas-core:second-brain` and its **Brain** rules. When those rules push the brain to a remote, say so in the proposal, naming the remote: the text then leaves this computer. With no brain, do not offer it.
- **A rules file**: the folder the placement table names. A new rules file gets a row in the global instruction file that says when to read it, shown under "Also changes".
- **A skill of the user's own**: ask where their agent loads personal skills if you do not know, and write the smallest skill that holds the procedure.
- **A plugin's skill**: do not edit it. Save the item with the `feedback` skill, and keep the memory, the only live copy, until that change ships: list it as open.

After the batch, run the inventory with the same options and `--entries` and compare: unchanged entries keep their ids, changed ones are gone or have new ids, and a numbered copy (`m-3f2a9c-2`) moves up a number when the copy before it goes. A finding your change caused, such as an index line whose file is gone, is a new item: show it with your proposal and **Stop and wait.** Do not repair it unasked.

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

- **Backups**: give the folder, and the restore lines exactly as the tool prints them:

  ```bash
  sh "{SKILL_DIR}/../setup/tools/python.sh" "{SKILL_DIR}/tools/backup.py" undo "{RUN_DIR}"
  ```

  It runs nothing. It prints one line per file, every path quoted for the shell: the copy back and its mode, or the removal of a file the run created. `# NO COMMAND:` stands for a file whose path reads as a secret: give the manifest it names. Never write a restore line of your own. Say the copies hold the old files and deserve the same care, and that the user decides when to delete the folder.
- **Check next session**: what proves the change worked. A promoted rule loads where it should (ask a new session about the topic), `MEMORY.md` is under its limit (run the inventory), a rules file is reached from its row.
- List the files in a git repository that you changed and did not commit.

## Deep pass over transcripts

Only when the user asks for it and names the folder. It looks for something the user explained or corrected in several sessions that no memory or instruction file holds.

1. Confirm the folder and how far back to look. Read nothing outside it.
2. Search the user's own turns for corrections and repeated explanations by phrase, and open only the passages that match. Never read sessions end to end.
3. Keep a candidate seen in two sessions or more that nothing in the inventory already says.
4. Present each like an item, labeled `new-1` and so on, with a one-line quote, the number of sessions, the proposed text and its place by the placement table. Before that, run the inventory with the same options plus `--file <destination>` and keep its `sha256`, or note that it does not exist. **Stop and wait.**
5. For an approved candidate, run the inventory again: the destination still has the hash you kept (or still does not exist), and none of its entries already says the same. Then follow steps 4.3 to 4.5 with that hash (or `--expect absent`) and write the approved text only. When a check fails, show the candidate again and **Stop and wait.** No other transcript text goes into any file.

Without transcripts, step 3 finds the same through repeated feedback entries and `--project all`.

## Error handling

- **No file found**: say which scope was searched and ask where the memory and instruction files are kept.
- **A file unreadable, not a regular file or refused**: the inventory says so. Tell the user, skip it, list it in the report.
- **`uv` is not installed**: stop and say the tools need it. Do not start them another way.
- **The backup folder is refused** (not a run folder that `start` made on this machine, or the config cannot be read): show the message and change nothing until it is fixed.
- **`NOT COMPARED:`** from `backup.py diff` (no copy in this run, or unreadable): say so, do not show the change another way, and save the file again before its next change.
- **The user stops midway**: report what was applied and where the copies are.
