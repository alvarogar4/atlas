# Workflow: Capture feedback

`{SKILL_DIR}` is the `feedback` skill's folder: its SKILL.md gives the path. `{TOOL}` below is:

```bash
bun --no-env-file --config=/dev/null "{SKILL_DIR}/tools/feedback.ts"
```

Each distinct problem in what the user said gets its own steps 1 to 6; two symptoms of one cause are one problem. When the tool says several configured checkouts list the plugin, ask which one and pass `--plugin <name> --repo <that checkout>`.

### 1. Find the target

The component that misbehaved (a skill, a command, an agent or a hook) and its plugin: `demo-notes:tidy-notes` is `--plugin demo-notes`. A repository's own skills, instruction file or scripts are `--repo <path>`. When it is not clear, ask: never fall back to the current folder or pass an installed copy.

Run `{TOOL} check` before you write anything. When the target's checkout shows `NOT A CHECKOUT` or `MISSING`, or no checkout lists the plugin, point at `/atlas-compound:setup` (naming the missing `ATLAS_COMPOUND_REPO` line), say nothing was saved, and stop.

### 2. Gather the context and name the cause

For the entry only: the observation word for word and the task; the agent, the working folder, its short git SHA and the session id (`CLAUDE_CODE_SESSION_ID`, else `not known`); every skill loaded, agent started and command typed in this session, except this skill and the command that started it; quotes, file names, paths and the exact output, each credential as `[redacted]`.

Then the cause, in two or three sentences, with a category. Propose no change and name no file to edit: `improve` does that.

| Category | The cause |
| --- | --- |
| `missing-context` | The instructions lacked a fact about the project or the task |
| `wrong-pattern` | They led to a way of working that does not fit the repository or the task |
| `missing-check` | A step or a check that should always happen was left out |
| `unclear-instruction` | The guidance is there and reads two ways |
| `tool-misuse` | The wrong tool, or the right one with the wrong arguments |
| `other` | None of these |

### 3. Write the two texts

In a `mktemp -d` folder outside every repository, write `issue.md` from `{SKILL_DIR}/templates/issue.md` (the problem as a generic pattern, in the first person, for a stranger to the user and the session) and `entry.md` from `{SKILL_DIR}/templates/entry.md` (step 2). The title names the component and the behavior ("tidy-notes drops nested bullets when it sorts"), never a person, client or project.

### 4. Check the issue text

```bash
{TOOL} save --plugin <name> --title "<title>" --body-file <folder>/issue.md --entry-file <folder>/entry.md --category <category> --dry-run
```

Rewrite each item under `blocked` as the generic pattern and check again. No GitHub remote, or an error about the target or the config: say nothing is saved, that the two files are in the temporary folder, and stop. Then read the title and body against `{SKILL_DIR}/reference/privacy.md` and rewrite until every row passes.

### 5. Show it and save

Show the user the title, the body and the repository the dry run named, then run the same command without `--dry-run`.

- `saved:` with the issue link and the entry path: step 6.
- `NOT SAVED: waiting for your review`: the repository is not private, or its visibility is unknown, and the entry is a draft. Review the text the tool printed as `privacy.md` says, then `{TOOL} save --resume <entry> --public-ok <code>`. Another wording: write it to `issue.md` and run `{TOOL} save --resume <entry> --title "<title>" --body-file <folder>/issue.md`, which prints a new text and code. When the user would rather not post it, leave the draft or close it with `{TOOL} mark <entry> --dismissed --reason "<why>"`.
- Any other `NOT SAVED:`: the first line of your answer says the feedback is not saved, with the tool's reason and what is left behind. Fix what the message names, then `{TOOL} save --resume <entry>` when a draft exists; save again only when nothing was written. A draft with this title from today is resumed; another problem needs another title.

Never rerun `save` with the same texts to get past a failure: `--resume` looks for the issue by the entry's id before it creates one.

**Recovery is read-only**: never close or edit an issue on your own.

- To close one, run `{TOOL} scrub <file>` on the comment until it passes, show the exact command (`gh issue close <number> -R <owner/name> --reason "not planned" --comment "Duplicate of #<n>"`) and ask. **Stop and wait.**
- To change its text when the user asks, never `gh issue edit`: `{TOOL} edit-issue --entry <entry> --issue <number> --body-file <file> [--title "<title>"]` prints what it would send and a code, and sends nothing. Review it as `privacy.md` says, then run it again with `--public-ok <code>`. A draft's issue is linked first with `{TOOL} save --resume <entry>`.

The draft holds both texts, so the temporary folder can go, except while the user may still answer or when nothing was written: then give the user its path.

### 6. Clean up and report

Remove the temporary folder. For each problem, the unsaved ones first: the problem with its category and cause in one line; the issue as filed (link, title and body, every word that left the computer); the entry's path and the workflows it records; and next, `/atlas-compound:improve` turns the issue into a pull request.

## Finish a draft

`{TOOL} list` shows drafts (entries whose issue was never created) with their paths; one marked "issue exists, link missing" only needs its link. Run `{TOOL} save --resume <entry>` and handle the answer as in step 5. A draft of another machine is finished on that machine.
