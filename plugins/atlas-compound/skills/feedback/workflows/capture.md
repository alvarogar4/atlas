# Workflow: Capture feedback

`{SKILL_DIR}` is the `feedback` skill's folder: its SKILL.md gives the path. `{TOOL}` below is:

```bash
sh "{SKILL_DIR}/../setup/tools/python.sh" "{SKILL_DIR}/tools/feedback.py"
```

For feedback about a repository's own files, use `--repo <path>` where a command says `--plugin <name>`. When the tool says several configured checkouts list the plugin, ask which one and pass both: `--plugin <name> --repo <that checkout>`.

### 1. Split the observation

Count the distinct problems in what the user said and the conversation it refers to. Each one gets its own steps 2 to 8. Two symptoms of one cause are one problem.

### 2. Find the target

Work out the component that misbehaved (a skill, a command, an agent or a hook) and its plugin: `demo-notes:tidy-notes` is plugin `demo-notes`, skill `tidy-notes`. A plugin's component is `--plugin <name>`. A repository's own skills, instruction file or scripts are `--repo <path>`. When it is not clear, ask the user: never fall back to the current folder, and never pass an installed copy.

Before you write anything, run `{TOOL} check`. It lists the configured checkouts with their plugins, their GitHub repository and whether it is private. A line with `NOT A CHECKOUT`, `MISSING` or `TRACKED` for the target, or no checkout that lists the plugin (name the missing `ATLAS_COMPOUND_REPO` line): point at `/atlas-compound:setup`, say nothing was saved, and stop.

### 3. Gather the private context

For the entry only:

- the observation, word for word, and what was being worked on;
- the agent, the working folder (`pwd`), its git SHA (`git rev-parse --short HEAD`, or none) and the session id (Claude Code exports `CLAUDE_CODE_SESSION_ID`, otherwise write `not known`);
- every skill loaded, agent started and command typed in this session, read from the conversation, leaving out this skill and the command that started it;
- quotes, file names, paths, the exact output.

### 4. Name the cause

In two or three sentences, with the category that fits:

| Category | The cause |
| --- | --- |
| `missing-context` | The instructions lacked a fact about the project or the task |
| `wrong-pattern` | They led to a way of working that does not fit the repository or the task |
| `missing-check` | A step or a check that should always happen was left out |
| `unclear-instruction` | The guidance is there and reads two ways |
| `tool-misuse` | The wrong tool, or the right one with the wrong arguments |
| `other` | None of these |

Stop at the cause: propose no change and name no file to edit. `improve` does that.

### 5. Write the two texts

In a temporary folder outside every repository (`mktemp -d`):

- `issue.md` from `{SKILL_DIR}/templates/issue.md`: the problem as a generic pattern, in the first person, for a reader who knows nothing about the user or the session;
- `entry.md` from `{SKILL_DIR}/templates/entry.md`: steps 3 and 4.

The title is one line that names the component and the behavior ("tidy-notes drops nested bullets when it sorts"), and no person, client or project.

### 6. Check the issue text

```bash
{TOOL} save --plugin <name> --title "<title>" --body-file <folder>/issue.md --entry-file <folder>/entry.md --category <category> --dry-run
```

- `NOT SAVED:` with a list under `blocked`: rewrite each item as the generic pattern and check again. No flag lets one through.
- `NOT SAVED: dry run:` with no GitHub remote: no issue can be created in that checkout. Say so and stop.
- An error about the target or the config: follow it and stop. Say that nothing is saved and that the two files are in the temporary folder.

Then read the title and the body against every row of `{SKILL_DIR}/reference/privacy.md`, and rewrite until each row passes.

### 7. Show it and save

Show the user the title, the body and the repository the dry run named. Then run the same command without `--dry-run`.

- `saved:` with the issue link and the entry path: go to step 8.
- `NOT SAVED: waiting for the user's OK`: the repository is not private, or its visibility could not be read. The entry is on disk as a draft. The tool printed the repository, the title and the body exactly as they would be sent, the entry's marker line included, and a code. Show it and ask whether it may be posted. **Stop and wait.** On yes, run `{TOOL} save --resume <entry> --public-ok <code>`.
  - Another wording: write it to `<folder>/issue.md`, read it against `privacy.md`, then run `{TOOL} save --resume <entry> --title "<title>" --body-file <folder>/issue.md` with no code and no new dry run. A list under `blocked` leaves the draft unchanged: rewrite and run it again. Otherwise the draft takes the new text and the tool prints a new code: show the new title and body. **Stop and wait.** Only the code of the text the user approved posts anything.
  - No: leave the draft, or close it with `{TOOL} mark <entry> --dismissed --reason "<why>"`.
- Any other `NOT SAVED:`: the first line of your answer says the feedback is not saved, with the tool's reason and what is left behind:

| The tool says | Left behind | Finish with |
| --- | --- | --- |
| The text holds what must not leave | Nothing | Rewrite, then step 6 again |
| The entry could not be written | Nothing | Fix the folder the message names, then save again |
| No GitHub remote, `gh` missing or logged out, the issue could not be created | A draft, with the issue text in it | `{TOOL} save --resume <entry>` once the cause is fixed |
| `gh` timed out, or did not answer with a new issue's address | A draft, and perhaps an issue without its link | `{TOOL} save --resume <entry>` |
| GitHub did not say whether an issue with this id exists | The draft, unchanged. No issue | `{TOOL} save --resume <entry>` once GitHub answers |
| Interrupted, or the tool failed | What the message names | `{TOOL} save --resume <entry>` when it names a draft |
| An entry with this title was already written today | The earlier entry | `--resume` it when it is a draft. Another problem needs another title |

Never run `save` again with the same texts to get past a failure: `--resume` looks for the issue by the entry's id before it creates one.

**Recovery is read-only.** Read issues freely (`gh issue view`, `gh issue list`), and never close or edit one on your own.

- To close one, show the exact command, such as `gh issue close <number> -R <owner/name> --reason "not planned" --comment "Duplicate of #<n>"`, and ask. **Stop and wait.**
- To change its text, never run `gh issue edit`. Write the text to a file and run `{TOOL} edit-issue --entry <entry> --issue <number> --body-file <file> [--title "<title>"]`. It checks the text (rewrite on `blocked`), prints what would be sent, and ends with `NOT EDITED: waiting for the user's OK` and a code. Show it. **Stop and wait.** On yes, run it again with `--public-ok <code>`: a file changed since then gets a new code and sends nothing. The tool keeps the entry's marker line and its copy of the text in step. To reword a draft's issue, link it first with `{TOOL} save --resume <entry>`.

When you leave a draft for later, remove the temporary folder (`rm -r <folder>`): the draft holds both texts. Keep the folder while the user may still answer, and when nothing was written, since it then holds the only copy: give the user its path.

### 8. Clean up and report

Remove the temporary folder (`rm -r <folder>`). Tell the user:

1. The problem as you understood it, with its category and cause in one line.
2. The issue as filed: its link, title and body, every word that left the computer.
3. The entry's path and the workflows recorded in it.
4. Next: `/atlas-compound:improve` turns the issue into a pull request.

With several problems, report each one, and say first if any is not saved.

## Finish a draft

A draft is an entry whose issue was never created. `{TOOL} list` shows drafts with their paths, and one shown as "issue exists, link missing" only needs its link. Run `{TOOL} save --resume <entry>` and handle the answer as in step 7. A draft of another machine is finished on that machine.
