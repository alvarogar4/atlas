# Workflow: Capture feedback

`{SKILL_DIR}` in this file is the `feedback` skill's folder: the parent of this file's `workflows/` folder, whichever skill sent you here. That skill's SKILL.md gives the real path.

**Purpose**: turn the user's observation into an issue anyone may read plus a private entry, and say plainly whether both were saved.

Every command below starts with the tool, written `{TOOL}`:

```bash
sh "{SKILL_DIR}/../setup/tools/python.sh" "{SKILL_DIR}/tools/feedback.py"
```

Where a command says `--plugin <name>`, use `--repo <path>` instead for feedback about a repository's own files. When the tool answers that several configured checkouts list the plugin, ask the user which one the feedback is for and pass both: `--plugin <name> --repo <that checkout>`.

## Process

### 1. Split the observation

Read what the user said and the conversation it refers to. Count the distinct problems. Each one gets its own run of steps 2 to 8: its own title, its own issue, its own entry. Two symptoms of one cause are one problem.

### 2. Find what it is about

Work out which component misbehaved: a skill, a command, an agent or a hook, and the plugin it belongs to. A name such as `demo-notes:tidy-notes` gives both: plugin `demo-notes`, skill `tidy-notes`.

| The feedback is about | Target |
| --- | --- |
| A component of a plugin | `--plugin <plugin name>` |
| Something that is no plugin: a repository's own skills, its instruction file, its scripts | `--repo <path of that repository>` |
| Not clear from the observation and the session | Ask the user. Never fall back to the current folder |

The tool resolves a plugin to the checkout of its source, as the Atlas config lists it. Never pass the folder of an installed copy.

Check that the target resolves before you write anything: `{TOOL} check` lists the configured checkouts, the plugins each one holds, its GitHub repository and whether it is private. A non-zero exit with `NOT A CHECKOUT`, `MISSING` or `TRACKED` on a line is about that configured checkout: when it is the target, point at `/atlas-compound:setup` and stop. When no checkout lists the plugin, tell the user which `ATLAS_COMPOUND_REPO` line is missing (the checkout of that plugin's source), point at `/atlas-compound:setup`, and stop: nothing is saved, and say so.

### 3. Gather the private context

Collect what the entry keeps and the issue never shows:

- the user's observation, word for word;
- what was being worked on when it happened;
- the agent (Claude Code, Codex, Grok or another), the working folder (`pwd`), its git SHA (`git rev-parse --short HEAD`, or none), and the session id when you know it (Claude Code exports `CLAUDE_CODE_SESSION_ID` to the shell; otherwise write `not known`);
- the observed workflows: every skill that was loaded, every agent that was started and every command the user typed in this session. Leave this skill and the command that started it out. Read the conversation for them. An empty list is right only when the session used none;
- the detail: quotes, file names, paths, the exact output.

### 4. Name the cause

Say why it happened, in two or three sentences, and pick the category that fits the cause:

| Category | The cause |
| --- | --- |
| `missing-context` | The instructions lacked a fact about the project or the task |
| `wrong-pattern` | The instructions led to a way of working that does not fit the repository or the task |
| `missing-check` | A step or a check that should always happen was left out |
| `unclear-instruction` | The guidance is there and can be read two ways |
| `tool-misuse` | The wrong tool, or the right tool with the wrong arguments |
| `other` | None of the above |

Stop at the cause. Do not propose the change and do not name the file to edit: `improve` does that with the whole repository in view.

### 5. Write the two texts

Make a temporary folder outside every repository (`mktemp -d`) and write two files in it:

- `issue.md` from `{SKILL_DIR}/templates/issue.md`: the problem as a generic pattern, in the first person, for a reader who knows nothing about the user or the session.
- `entry.md` from `{SKILL_DIR}/templates/entry.md`: everything from steps 3 and 4. Keep the line `- Working folder:` as the template writes it; the tool reads it.

Write the title as one line that names the component and the behavior ("tidy-notes drops nested bullets when it sorts"). It names no person, client or project.

### 6. Check the issue text

Run the whole check without creating anything:

```bash
{TOOL} save --plugin <name> --title "<title>" --body-file <folder>/issue.md --entry-file <folder>/entry.md --category <category> --dry-run
```

- A line `NOT SAVED:` with a list under `blocked`: each item is something that must not leave the computer. Rewrite the sentence as the generic pattern and run the check again. There is no flag that lets a blocked item through.
- A list under `check these`: words this machine knows (a folder of the working path, the machine's name) that may or may not be private here. Judge each one. Keep it only when it names nothing private.
- `NOT SAVED: dry run:` with no GitHub remote: no issue can be created in that checkout, so the feedback cannot be saved there. Say so and stop.
- An error about the target or the config: follow what it says and stop. Nothing is saved: say so, and say that the two files are still in the temporary folder.

Then read the title and the body yourself against every row of `{SKILL_DIR}/reference/privacy.md`. The tool sees patterns; only you can tell that a word is a client's name. Rewrite until every row passes.

### 7. Show it and save

Show the user the title, the body, and the repository the dry run named. Then save:

```bash
{TOOL} save --plugin <name> --title "<title>" --body-file <folder>/issue.md --entry-file <folder>/entry.md --category <category>
```

- `saved:` with the issue link and the entry path: both halves exist. Go to step 8.
- `NOT SAVED: waiting for the user's OK`: the repository is not private, or its visibility could not be read. The private entry is already on disk as a draft. Above the message the tool prints the repository, the title and the body exactly as they would be sent, the entry's marker line included, and the message ends with a code that stands for exactly that. Show the user what it printed and ask whether this text may be posted there. **Stop and wait.** After their OK, run `{TOOL} save --resume <entry> --public-ok <code>`.
  - Another wording: write the new body to `<folder>/issue.md`, read it against `{SKILL_DIR}/reference/privacy.md` as in step 6, then run `{TOOL} save --resume <entry> --title "<title>" --body-file <folder>/issue.md`, without a code. Do not repeat the dry run: it would only find the draft. The tool runs its check on the new text. A list under `blocked` means the draft is unchanged: rewrite and run the command again. Otherwise the draft now holds the new text, and the tool answers with the `check these` items, if any, and a new code. Judge the items and show the user the new title and body. **Stop and wait.** Only after their OK to that text, run `--resume` with the new code. A code for an earlier text posts nothing.
  - No: leave the draft as it is, or close it with `{TOOL} mark <entry> --dismissed --reason "<why>"`.
- Any other `NOT SAVED:`: the feedback is not saved. Tell the user so in the first line of your answer, with the reason the tool gave and what is left behind:

| The tool says | Left behind | What finishes it |
| --- | --- | --- |
| The text holds things that must not leave | Nothing | Rewrite, then step 6 again |
| The private entry could not be written | Nothing | Fix the folder the message names, then save again |
| No GitHub remote, `gh` not installed or not logged in, the issue could not be created | A draft entry, with the issue text inside it | `{TOOL} save --resume <entry>` once the cause is fixed |
| `gh` did not answer in time, or not with the address of the new issue | A draft entry, and perhaps an issue without its link | `{TOOL} save --resume <entry>`: it looks for the issue by its id before it creates one |
| GitHub did not say whether an issue with this id exists | The draft, unchanged. No issue was created, so that there are never two | `{TOOL} save --resume <entry>` once GitHub answers |
| The issue could not be confirmed, or `gh` answered with an issue of another repository | The draft, without a link, and perhaps the issue | `{TOOL} save --resume <entry>` |
| An issue already carries this id with another text | The draft, unchanged. The issue is what was posted | `{TOOL} save --resume <entry>` without `--title` and `--body-file` links it as it is. Another wording is a change on GitHub: see the rule under this table |
| Several issues carry this id, or someone else filed the one that does | The draft, unchanged | Look at the issues the tool names (`gh issue view`, read-only) and tell the user what you found. An issue that is not this entry's has to lose its marker line (`<!-- atlas-compound-feedback: <id> -->`) on GitHub before `{TOOL} save --resume <entry>`: closing it is not enough, because closed issues are searched too. That is a change on GitHub: see the rule under this table |
| The entry was written for another repository than the checkout's origin now names | The draft, unchanged | Tell the user. Nothing is sent until origin points back, or the feedback is saved again for the new repository |
| Interrupted, or the tool failed | What the message names | `{TOOL} save --resume <entry>` when it names a draft |
| An entry with this title was already written today | The earlier entry | `--resume` it when it is a draft. A different problem needs a different title |

Never run `save` a second time with the same texts to get past a failure: use `--resume`, so that one problem never gets two issues. One rare case still makes two: GitHub creates the issue, its answer never arrives, and more than 30 newer issues are filed in that repository before its search shows the first one, so `--resume` finds nothing and creates a second issue, which the entry then links. `status` then shows the first one as an open issue without an entry here: propose to close it as a duplicate of the issue the entry links, under the rule below.

**Recovery is read-only.** Reading an issue (`gh issue view`, `gh issue list`) is fine. Never close or edit an issue on your own, in any recovery above.

- To close one, show the user the exact command, with the host, the repository and the issue number, for example `GH_HOST=github.com gh issue close <number> -R <owner/name> --reason "not planned" --comment "Duplicate of #<n>"`, and ask. **Stop and wait.** Run it only after the user's yes to that command.
- To change its text (a new wording, or a body without its marker line), never run `gh issue edit` yourself: write the text to a file and run `{TOOL} edit-issue --entry <entry> --issue <number> --body-file <file> [--title "<title>"]`. It checks the text (a list under `blocked`: rewrite and run it again), prints the repository, the issue and the text exactly as they would be sent, and ends with `NOT EDITED: waiting for the user's OK` and a code. Show the user what it printed. **Stop and wait.** After their yes, run the same command with `--public-ok <code>`: it sends the text it checked, and a file that changed since then gets a new code and sends nothing. On the issue the entry links, the tool adds the entry's marker line itself and updates the entry's copy of the text, so a later `save --resume` still finds the issue. To reword a draft's issue, link it first with `{TOOL} save --resume <entry>`.

Remove the temporary folder (`rm -r <folder>`) once you leave a draft for later: the draft holds both texts, and a later rewording starts from a new file. Keep it while the user may still answer in this conversation, and keep it when nothing was written: it then holds the only copy, so tell the user its path.

### 8. Clean up and report

Remove the temporary folder (`rm -r <folder>`): the entry now holds both texts.

Tell the user:

1. What you understood the problem to be, and its category and cause in one line.
2. The issue as it was filed: its link, its title and its body, so the user sees every word that left the computer.
3. The path of the entry, and the workflows you recorded in it (skills, agents, commands).
4. The next step: `/atlas-compound:improve` turns the issue into a pull request.

With several problems, report each one, and say first if any of them is not saved.

## Finish a draft

A draft is an entry whose issue was never created. `{TOOL} list` shows drafts with their paths. A draft shown as "issue exists, link missing" only needs its link. To finish either kind, run `{TOOL} save --resume <entry>` and handle the answer as in step 7. A draft of another machine is finished on that machine.
