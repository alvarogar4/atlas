# Workflow: Capture feedback

`{SKILL_DIR}` is the `feedback` skill's folder: its SKILL.md gives the path. `{TOOL}` below is:

```bash
bun --no-env-file --config=/dev/null "{SKILL_DIR}/tools/feedback.ts"
```

When the tool says several configured checkouts list the plugin, ask which one and pass both: `--plugin <name> --repo <that checkout>`.

### 1. Split the observation

Count the distinct problems in what the user said and the conversation it refers to: each gets its own steps 2 to 8. Two symptoms of one cause are one problem.

### 2. Find the target

Work out the component that misbehaved (a skill, a command, an agent or a hook) and its plugin: `demo-notes:tidy-notes` is `--plugin demo-notes`. A repository's own skills, instruction file or scripts are `--repo <path>`. When it is not clear, ask the user: never fall back to the current folder, and never pass an installed copy.

Run `{TOOL} check` before you write anything. When the target's checkout shows `NOT A CHECKOUT` or `MISSING`, or no checkout lists the plugin, point at `/atlas-compound:setup` (naming the missing `ATLAS_COMPOUND_REPO` line), say nothing was saved, and stop.

### 3. Gather the private context

For the entry only: the observation word for word and the task; the agent, the working folder, its short git SHA and the session id (`CLAUDE_CODE_SESSION_ID`, else `not known`); every skill loaded, agent started and command typed in this session, except this skill and the command that started it; quotes, file names, paths and the exact output, each credential as `[redacted]`.

### 4. Name the cause

In two or three sentences, with its category. Stop at the cause: propose no change and name no file to edit (`improve` does that).

| Category | The cause |
| --- | --- |
| `missing-context` | The instructions lacked a fact about the project or the task |
| `wrong-pattern` | They led to a way of working that does not fit the repository or the task |
| `missing-check` | A step or a check that should always happen was left out |
| `unclear-instruction` | The guidance is there and reads two ways |
| `tool-misuse` | The wrong tool, or the right one with the wrong arguments |
| `other` | None of these |

### 5. Write the two texts

In a temporary folder outside every repository (`mktemp -d`), write `issue.md` from `{SKILL_DIR}/templates/issue.md` (the problem as a generic pattern, in the first person, for a reader who knows nothing about the user or the session) and `entry.md` from `{SKILL_DIR}/templates/entry.md` (steps 3 and 4). The title names the component and the behavior ("tidy-notes drops nested bullets when it sorts"), and no person, client or project.

### 6. Check the issue text

```bash
{TOOL} save --plugin <name> --title "<title>" --body-file <folder>/issue.md --entry-file <folder>/entry.md --category <category> --dry-run
```

Items under `blocked`: rewrite each as the generic pattern and check again; no flag lets one through. No GitHub remote, or an error about the target or the config: say nothing is saved, that the two files are in the temporary folder, and stop. Then read the title and the body against every row of `{SKILL_DIR}/reference/privacy.md`, and rewrite until each row passes.

### 7. Show it and save

Show the user the title, the body and the repository the dry run named. Then run the same command without `--dry-run`.

- `saved:` with the issue link and the entry path: go to step 8.
- `NOT SAVED: waiting for the user's OK`: the repository is not private, or its visibility is unknown. The entry is a draft, and the tool printed exactly what would be sent, with a code. Show it and ask whether it may be posted. **Stop and wait.** On yes, run `{TOOL} save --resume <entry> --public-ok <code>`. For another wording, write it to `issue.md`, check it against `privacy.md`, and run `{TOOL} save --resume <entry> --title "<title>" --body-file <folder>/issue.md`: show the new text and code, and **Stop and wait.** Only the code of the text the user approved posts. On no, leave the draft or close it with `{TOOL} mark <entry> --dismissed --reason "<why>"`.
- `NOT SAVED: waiting for your review`: the same, except that the selected Atlas config hands this OK to you. Review the printed text as `privacy.md` says. When it passes, run `{TOOL} save --resume <entry> --public-ok <code>`. When one fails, rewrite `issue.md` and run `{TOOL} save --resume <entry> --title "<title>" --body-file <folder>/issue.md`, which prints the new text and code to review. When you are unsure, show the text to the user and go on as for the user's OK.
- Any other `NOT SAVED:`: the first line of your answer says the feedback is not saved, with the tool's reason and what is left behind. Fix what the message names, then `{TOOL} save --resume <entry>` when a draft exists; save again only when nothing was written. When an entry with this title was already written today, `--resume` it if it is a draft; another problem needs another title.

Never run `save` again with the same texts to get past a failure: `--resume` looks for the issue by the entry's id before it creates one.

**Recovery is read-only**: read issues freely, never close or edit one on your own.

- To close one, write any comment to a file and run `{TOOL} scrub <file>` until it passes. Show the exact command, such as `gh issue close <number> -R <owner/name> --reason "not planned" --comment "Duplicate of #<n>"`, and ask. **Stop and wait.**
- To change its text, never `gh issue edit`: run `{TOOL} edit-issue --entry <entry> --issue <number> --body-file <file> [--title "<title>"]`, which checks the text, prints what would be sent and a code, and sends nothing. Show it. **Stop and wait.** On yes, run it again with `--public-ok <code>`. A draft's issue gets linked first with `{TOOL} save --resume <entry>`.

When you leave a draft for later, remove the temporary folder: the draft holds both texts. Keep it while the user may still answer, and when nothing was written, since it then holds the only copy: give the user its path.

### 8. Clean up and report

Remove the temporary folder. Tell the user, for each problem, and first if any is not saved:

1. The problem as you understood it, with its category and cause in one line.
2. The issue as filed: its link, title and body, every word that left the computer.
3. The entry's path and the workflows recorded in it.
4. Next: `/atlas-compound:improve` turns the issue into a pull request.

## Finish a draft

A draft is an entry whose issue was never created; `{TOOL} list` shows drafts with their paths, and one marked "issue exists, link missing" only needs its link. Run `{TOOL} save --resume <entry>` and handle the answer as in step 7. A draft of another machine is finished on that machine.
