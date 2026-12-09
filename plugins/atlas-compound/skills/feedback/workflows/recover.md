# Workflow: Recover a save

`{SKILL_DIR}` is the `feedback` skill's folder, and `{TOOL}` is the command at the top of `workflows/capture.md`. For a save that failed, a draft to finish, or a filed issue to close or reword.

## A save that failed

| The tool says | Left behind | Finish with |
| --- | --- | --- |
| The text holds what must not leave | Nothing | Rewrite, then step 6 of `workflows/capture.md` again |
| The entry could not be written | Nothing | Fix the folder the message names, then save again |
| No GitHub remote, `gh` missing or logged out, the issue not created, `gh` timed out or gave no new issue's address, GitHub did not say whether the issue exists, an interruption, a tool failure | A draft with the issue text (perhaps also an issue without its link), or what the message names | `{TOOL} save --resume <entry>` once the cause is fixed |
| An entry with this title was already written today | The earlier entry | `--resume` it when it is a draft. Another problem needs another title |

Never run `save` again with the same texts to get past a failure: `--resume` looks for the issue by the entry's id before it creates one.

**Recovery is read-only.** Read issues freely (`gh issue view`, `gh issue list`), and never close or edit one on your own.

- To close one, write any comment to a file and run `{TOOL} scrub <file>` until it passes. Show the exact command, such as `gh issue close <number> -R <owner/name> --reason "not planned" --comment "Duplicate of #<n>"`, and ask. **Stop and wait.**
- To change its text, never run `gh issue edit`. Write the text to a file and run `{TOOL} edit-issue --entry <entry> --issue <number> --body-file <file> [--title "<title>"]`. It checks the text (rewrite on `blocked`), prints what would be sent, and ends with `NOT EDITED: waiting for the user's OK` and a code. Show it. **Stop and wait.** On yes, run it again with `--public-ok <code>`: a file changed since then gets a new code and sends nothing. To reword a draft's issue, link it first with `{TOOL} save --resume <entry>`.

## Finish a draft

A draft is an entry whose issue was never created. `{TOOL} list` shows drafts with their paths, and one shown as "issue exists, link missing" only needs its link. Run `{TOOL} save --resume <entry>` and handle the answer as in step 7 of `workflows/capture.md`. A draft of another machine is finished on that machine.
