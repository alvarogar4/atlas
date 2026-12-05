# Workflow: Review
`{SKILL_DIR}` in this file is the `memory-review` skill's folder: the parent of this file's `workflows/` folder, whichever skill sent you here. That skill's SKILL.md gives the real path.

**Purpose**: go through memory files and instruction files with the user and apply only what they approve. Steps 1 to 3 only read. Step 4 is the only one that writes, and it writes approved items only.

Run **Brain** from SKILL.md. Read `reference/verdicts.md` before step 3: it holds the verdicts, the placement table and the findings.

### 1. Take the inventory

```bash
sh "{SKILL_DIR}/../setup/tools/python.sh" "{SKILL_DIR}/tools/inventory.py"
```

- **The user named the paths to review** (a folder, a file, a repository): the review is restricted to them. Run the inventory with `--only` and one option per path: `--memory DIR` for a folder of memory files, `--file PATH` for an instruction or rules file or a folder of them, `--repo DIR` for a repository. Keep `--only` on every later run of this conversation. The restriction covers everything you read for the review, the evidence of step 3 included: before you open anything outside the named paths, such as a rules folder that a named file points at or the installed skills, ask the user.
- **Otherwise** run it plain. The default scope is the global instruction files and rules, the instruction files of the repository you are in, and the memory of the current project (`reference/layout.md`).
- Memory that lives somewhere else (a memory folder that was moved, a subagent's memory, another agent's store) is not found by itself. When the user mentions one, ask for the folder and add it with `--memory DIR`.
- Rules read on demand are not found by themselves either. When the global instruction file points at a rules folder, or the brain has a `.rules/` folder, add that folder with `--file DIR`: only then does a memory that repeats one of those rules show up as a duplicate. In a restricted review, ask first.
- A link that leads out of the scope is not followed (`skipped-link`). Tell the user where it leads, and add the target with the option the finding names only when they say so.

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

1. **Read.** Run the inventory again for the agreed scope with `--json`, and use the same options on every run from here on: ids and hashes compare only between runs with the same options. Keep this run. It gives each file's `sha256` and each entry's id, lines, section and flags, and it is what the user's approvals are checked against in step 4. Then read every file in scope whole: the inventory's quote is only an entry's first line.
2. **Report the findings about the files** before any item: the list is in `reference/verdicts.md` → Findings about the files. A finding that calls for a change becomes an item in a batch like any other.
3. **Gather evidence for each item**, cheapest first, and stop as soon as the verdict is clear. None of these sources is required: use what is there. In a restricted review, a source outside the named paths needs the user's OK first.
   - The inventory's flags: a path that does not exist (`refs`), the same text elsewhere (`same`), nearly the same words elsewhere (`similar`), an index line that loads in part or not at all (`loaded` is `partly` or `no`).
   - The thing the item names: does the path, command, tool, setting or skill still exist, has the date passed, does the claim still hold in the file it points at.
   - Whether something else already says it: search the instruction files and the rules files in scope and the installed skills for the same rule, and check whether the tool already behaves that way by default.
   - Git history, for a file in a repository: `git -C <repo> log --follow --format='%as %s' -- <file>` shows how often it changes, and `git -C <repo> log -S'<a few words of the item>' --format='%as %s' -- <file>` shows when a line arrived.
   - Feedback entries, when the `feedback` skill of this plugin is set up: `sh "{SKILL_DIR}/../setup/tools/python.sh" "{SKILL_DIR}/../feedback/tools/feedback.py" list --json --local`. With `--local` it reads the entries on this machine and does not go to GitHub. Two or more entries about the same behavior mean a correction that keeps coming back. When the command fails, go on without this source.
   - The session log, when it is on: load the `analytics` skill and ask it what the item depends on, such as whether the skill a memory talks about is ever loaded, or whether the error it warns about still happens.

   With no evidence either way, say so. Then the verdict is Keep or Ask, never Delete.
4. **Present one batch** of five to ten items, the ones you are most sure of first. One item looks like this:

   ```
   m-3f2a9c · Fix · {file as the inventory shows it}:{line}
   > {the item's first line, as the inventory quotes it}
   Why: {the reason and the evidence, one or two lines}
   Proposed: {the new text | where it goes and why there | which copy stays}
   Also changes: {id} · {file}:{line} > {that entry's quote}
   ```

   Keep verdicts need no "Proposed" line and can share one line each. An Ask item is one question with your default. Quote an item that holds a secret the way the inventory does, with the value removed.

   "Also changes" has one line for every other entry or file the change touches, so that the user approves all of it: the line in `MEMORY.md` that goes with a deleted memory file, the copy that a Merge rewrites and each copy it removes, the file a Promote writes into (its path, and whether it exists yet). Leave the line out when the change touches one entry only.
5. End the batch with what the user can answer: approve all, approve some by id, change a verdict, or say no to an item. **Stop and wait.**
6. Do what the answer says and no more. Approved items go to step 4 now. A changed verdict replaces yours. A "no" is final for this run. An item the answer does not mention is not approved: leave it, and list it as open in the report.
7. After step 4, show the next batch. When no item is left, go to step 5.

### 4. Apply what was approved

Before the first change of the run, make the run's backup folder and keep its path:

```bash
sh "{SKILL_DIR}/../setup/tools/python.sh" "{SKILL_DIR}/tools/backup.py" start
```

Then, for each approved item, one at a time:

1. **Check that nothing moved since the user approved.** Run the inventory with the same options and `--json`. Check the item's entry and every entry under "Also changes" the same way:
   - The file's `sha256` is the one you hold for that file: the one from the run of step 3.1, or, once you have changed the file in this run, the `sha256 now` that step 4.5 printed after your last change to it.
   - The entry is there under its id, with the `section` and the `quote` the user saw.
   - A file the change creates still does not exist.

   When one of these fails, the file changed after the user saw the item. Apply nothing. Show the item again as it reads now, say what changed, and **Stop and wait.** The id alone does not prove it is the same entry: when the first of two identical entries is removed, the second one takes over its id.

   **A numbered copy needs a new OK after any change to its file.** When the item's entry, or an entry under its "Also changes", was marked `repeats` in the run the user approved from, and you have changed that file since in this run, the approval is void, even when every check above passes: removing one copy moves the numbers of the copies after it, so the approved id can now name the copy the user declined. Apply nothing to that group. Show every copy of it that is left, as the inventory reads now, ask again, and **Stop and wait.**
2. **Name the real file.** When the inventory shows a `real` path or other paths for the same file, say which file changes and which paths point at it.
3. **Copy every file the change touches**, the destination of a promotion included, right before you touch it, also when the file was copied earlier in this run. One command per file, with the hash that step 4.1 checked for it:

   ```bash
   sh "{SKILL_DIR}/../setup/tools/python.sh" "{SKILL_DIR}/tools/backup.py" save "{RUN_DIR}" --expect {SHA256} "{FILE}"
   ```

   For a file the change creates, write `--expect absent`: the tool records it as new and creates it empty, only when nothing is there yet. When its folder does not exist, make the folder first (`mkdir -p`), as part of the approved change. The tool copies nothing unless the file is still the one the user approved. Go on only when the line starts with `saved:`, `kept:` (the file already has its copy from before this run) or `new:` (the file did not exist before this run). On `NOT SAVED:` leave the file alone and tell the user. When it says the file is not the one that was approved, show the item again as it reads now and **Stop and wait.**
4. **Make the change right after the copy**, with no other step in between, and nothing next to it:
   - **Fix**: replace the entry's lines with the approved text.
   - **Delete**: remove the entry's lines. A memory that has its own file goes together with its line in `MEMORY.md`, in the same change.
   - **Merge**: put the approved text in the copy that stays, check that it is there, then remove the others.
   - **Promote**: write the destination first, check that it is there, then remove the source. The item ends up in one place.
   - **An item the inventory flags as a secret**: replace its lines by the line numbers the run of step 4.1 gives, instead of matching the old text, and say that the old line was removed, without quoting it.
5. **Show what the change did**, for each file it touched:

   ```bash
   sh "{SKILL_DIR}/../setup/tools/python.sh" "{SKILL_DIR}/tools/backup.py" diff "{RUN_DIR}" "{FILE}"
   ```

   It prints the lines this change added and removed, and no line around them, with every value that looks like a secret taken out. For a file that holds such a value, or held one before the change, or that is not UTF-8 text, it prints the line numbers only: then say in your own words what you changed, without the value. Show that output as it is. Do not run `diff` yourself and do not print the file: either one can show a secret that sits next to the change. Keep the `sha256 now` line: it is the hash that step 4.1 expects for the next item in this file.

Where a promotion writes:

- **An instruction or rules file in a git repository**: edit it and stop. Leave the commit to the user unless they ask for it, and follow that repository's own rules for branches and reviews.
- **The brain**: save through `atlas-core:second-brain` and its **Brain** rules, which also say how a brain in git is committed. When those rules push the brain to a remote, say so in the proposal, with the remote, before the user approves the item: the promoted text then leaves this computer. With no brain, do not offer this destination.
- **A rules file**: the folder the placement table names. A new rules file gets one row in the global instruction file that says when to read it. That row is part of the approved change: show it under "Also changes".
- **A skill of the user's own**: ask where their agent loads personal skills from if you do not know. Write the smallest skill that holds the procedure.
- **A skill of a plugin**: do not edit it. Load the `feedback` skill and save the item as an observation about that plugin. The memory stays where it is until that change ships, because it is the only live copy of the rule: list it as open in the report.

After the batch, run the inventory once more with the same options and `--entries`, and compare it with the run before. Every entry you did not change has the id it had, and the changed ones are gone or have new ids. One exception: a numbered copy (`m-3f2a9c-2`) moves up a number when the copy before it is gone. A finding that was not there before and that your change caused, such as an index line whose file is gone, is a new item: show it with your proposal and **Stop and wait.** Do not repair it unasked.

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

- **Backups**: give the folder and the commands that put the files back, as the tool prints them:

  ```bash
  sh "{SKILL_DIR}/../setup/tools/python.sh" "{SKILL_DIR}/tools/backup.py" undo "{RUN_DIR}"
  ```

  It runs nothing. It prints one line per file: the copy over the file and then its mode back, or the removal of a file the run created, every path quoted for the shell. Relay those lines as they are, and never write a restore command of your own. A `NO COMMAND:` line names a file whose copy or mode cannot be trusted: pass it on. Say that the copies hold the files as they were, so they deserve the same care, and that the user decides when to delete the folder.
- **Check next session**: name what proves the change worked. A promoted rule loads where it should (in a new session, ask what the agent knows about the topic). `MEMORY.md` is under its limit (run the inventory). A rules file is reached from the row that points at it.
- Files in a git repository that you changed and did not commit: list them.

## Deep pass over transcripts

Only when the user asks for it and names the folder. It looks for one thing: something the user had to explain or correct in several sessions that no memory and no instruction file holds.

1. Confirm the folder and how far back to look. Read nothing outside it.
2. Search the user's own turns for corrections and repeated explanations: search for phrases first, and open only the passages that match. Do not read sessions end to end.
3. Keep a candidate only when it shows up in two sessions or more and nothing in the inventory already says it.
4. Present each candidate like an item, with a label in place of an id (`new-1`), a one-line quote, the sessions it was seen in as a count, the proposed text and where it belongs by the placement table. Before you present it, run the inventory with the same options plus the destination (`--file PATH`) and keep the destination's `sha256`, or note that the file does not exist yet. **Stop and wait.**
5. Apply an approved candidate this way. It has no inventory id, so step 4.1 does not fit it:
   1. Run the inventory again with the same options. The destination's `sha256` is the one you kept, or the file still does not exist.
   2. The approved text is still absent there: no entry of the destination says the same thing.
   3. When both hold, go on with steps 4.3 to 4.5: copy the destination with `--expect` and the hash you kept (or `--expect absent`), write the approved text and nothing else, show what the change did. When one fails, show the candidate again and **Stop and wait.**

   Copy no transcript text into any file beyond the approved text.

Without transcripts, the same question has two cheaper answers, and both are part of step 3: repeated corrections in the feedback entries, and the same or nearly the same memory in several projects (`--project all`).

## Error handling

- **The inventory finds no file**: say which scope it looked in, and ask where the agent's memory and instruction files are kept.
- **A file could not be read, is not a regular file, or was refused**: the inventory says so. Tell the user, skip it, and list it in the report.
- **`uv` is not installed**: stop and say that the tools need it. Do not start the tools another way.
- **The backup folder is refused** (it would sit inside a git checkout, it is not a run folder that `start` made on this machine, or the config file cannot be read): show the message and make no change until the user fixes it.
- **`NOT COMPARED:`** from `backup.py diff`: the file has no copy in this run, the copy of its last save is gone or was changed, or the file cannot be read. Say so, and do not show the change another way. Save the file again before its next change.
- **The user stops in the middle**: report what was applied so far and where the copies are.
