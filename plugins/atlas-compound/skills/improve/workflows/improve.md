# Workflow: Improve from feedback

`{SKILL_DIR}` in this file is the `improve` skill's folder: the parent of this file's `workflows/` folder, whichever skill sent you here. That skill's SKILL.md gives the real path.

**Purpose**: turn each open feedback issue into a pull request in the repository that owns the problem.

Every `{TOOL}` below is the feedback tool:

```bash
uv run --no-project --quiet python -I "{SKILL_DIR}/../feedback/tools/feedback.py"
```

## Process

### 1. Collect the items

Run `{TOOL} list --json`. It returns one object per repository (`path` is its checkout, `github` its `owner/name`) with `entries` (each with `status`, `path`, `machine`, `issue_number`, `issue_state`), `issue_only` (open feedback issues that have no entry on this machine) and `legacy`.

| The request | The items |
| --- | --- |
| No argument | Every entry with `status` `pending` whose issue is open, and every `issue_only` item, in every repository |
| An issue number or link | That issue. Find it in the list for its entry. A bare number that fits several repositories: ask which one |
| The path of an entry | That entry and its issue |

Then sort out what is not an item:

- A pending entry whose `issue_state` is `closed`: the change was made elsewhere. Do not redo it. Tell the user, and offer to record it with `{TOOL} mark <entry> --applied --pr <link>` when a pull request closed the issue, or `--dismissed --reason "<why>"` when it was closed without one.
- A draft (`status` `draft`): it has no issue yet. Say so and point at `/atlas-compound:feedback` to finish it.
- A legacy entry (under `.claude/learnings/feedback/`): it has no issue. Never take one up on your own. When the user points at one by path, say that it has no issue and ask whether to file one through `/atlas-compound:feedback` first. **Stop and wait.**
- `github_error` set for a repository: GitHub could not be reached, so its issues cannot be read. Say so and skip that repository.

When nothing is left, say that no feedback is pending and stop.

When several items belong to one repository, ask once whether they go into one pull request each or one together. The default, and the answer when nobody can be asked, is one pull request per issue.

### 2. Read each item

For each item, read the public half and, when it is here, the private half:

```bash
gh issue view <number> -R <owner/name> --json number,title,body,state,url
```

- The entry, when the list gave a path: the observation, the session, the observed workflows and the analysis.
- No entry on this machine: say "working from the issue alone" in the report for this item. The issue names the plugin, the component and the category.

### 3. Read the repository's rules

In the checkout (`path` from the list), read what governs a change, before you propose one:

- its `CLAUDE.md` or `AGENTS.md`, and `CONTRIBUTING.md` when there is one: layout, style, the checks to run before a pull request, whether a change needs a version bump;
- its pull request template (`.github/pull_request_template.md`), when there is one;
- its recent history, for the form of branch names and commit messages: `git -C <checkout> log --oneline -15`.

### 4. Identify the target

Follow `{SKILL_DIR}/reference/identify-target.md`. Show the user the result for each item:

```
Issue: #<n> <title>
Target: <file path in the repository>
Change: create | update | remove
Confidence: high | medium | low
Why: <one sentence>
Proposed change: <what will be different, in two or three lines>
```

With low confidence, ask the user to confirm or correct the target. **Stop and wait.** With medium or high confidence, go on.

When the right fix belongs in another repository than the one that holds the issue, do not change this one. Say where it belongs and offer to file feedback there.

### 5. Open a worktree

Never switch branches in the user's checkout, and never touch its uncommitted work. Make the change in a temporary worktree that starts from the remote's default branch:

```bash
git -C <checkout> fetch origin
base=$(gh repo view <owner/name> --json defaultBranchRef -q .defaultBranchRef.name)
work=$(mktemp -d)/change
git -C <checkout> worktree add -b <branch> "$work" "origin/$base"
```

Name the branch as the repository's history does. Without a convention there, use `feedback/<issue number>-<a few words of the issue title>`, for example `feedback/12-keep-nested-bullets`. The name comes from the issue's public text, never from the entry.

### 6. Make the change

Work only inside the worktree.

1. **Read before you change.** Read the target file whole, and keep its structure and style.
2. **Remove the cause.** When the feedback is "stop doing X", delete or rewrite the lines that produce X. Do not add a "do not X" beside them.
3. **Fix it everywhere.** Search the repository for the same instruction or pattern in other skills, commands, agents and reference files (`grep -rn "<pattern>" "$work"`), and apply the same fix to every copy. List the files you changed for this reason in the pull request.
4. **Keep the private half out.** No quote, name, path or example from the entry goes into the change. Invent a neutral example when one is needed.
5. **Follow the repository's rules.** When they ask for a version bump, bump the plugin's version once in this run, however many items touch that plugin. Run the checks the rules name. A check that fails is fixed before anything is pushed, or the item stops here and is reported as failed.

### 7. Check the texts and open the pull request

Commit in the worktree, with a message in the repository's style that describes the change in public terms.

Write the pull request body to a file outside the repository (`<folder>/pr.md`), from the repository's template when it has one: what changed and why, as a generic pattern, the other files fixed for the same reason, and on a line of its own:

```
Closes #<n>
```

One such line per issue this pull request fixes, and no closing keyword (`closes`, `fixes`, `resolves` and their forms) anywhere else in the title or the body: write `(see #<n>)` for any other reference.

Check everything that leaves:

```bash
{TOOL} scrub <folder>/pr.md --title "<pull request title>" --repo <checkout> --closes <n> [--entry <entry>]
git -C "$work" log "origin/$base..HEAD" --format=%B > <folder>/commits.txt
git -C "$work" branch --show-current >> <folder>/commits.txt
{TOOL} scrub <folder>/commits.txt --repo <checkout> [--entry <entry>]
```

The second file holds every commit message and the branch name.

Exit code 0 is a pass, 1 means blocked items to rewrite, 2 means the check did not run and nothing may be pushed. Pass `--entry` when this machine has the entry: the check then also knows the working folder of the session the feedback came from. Judge each `check these` line. Then read the title, the body, the commit messages, the branch name and the diff (`git -C "$work" diff "origin/$base..HEAD"`) against `{SKILL_DIR}/../feedback/reference/privacy.md`, row by row.

Read the repository's visibility:

```bash
gh repo view <owner/name> --json visibility -q .visibility
```

Anything other than `PRIVATE`, or no answer: show the user the title, the body and the list of changed files, and ask whether to push. **Stop and wait.**

Then push the branch and open the pull request against the default branch. Never merge it:

```bash
git -C "$work" push -u origin <branch>
gh pr create -R <owner/name> --head <branch> --base "$base" --title "<title>" --body-file <folder>/pr.md
```

### 8. Record and clean up

When this machine has the item's entry, in its own machine folder:

```bash
{TOOL} mark <entry> --applied --pr <pull request link>
```

An entry that came from another machine is not changed here: the tool refuses, and that machine records it later. For an item without an entry there is nothing to record: the `Closes` line links the pull request to the issue.

Remove the worktree and the local branch, which now lives on the remote:

```bash
git -C <checkout> worktree remove "$work"
git -C <checkout> branch -D <branch>
```

When a step failed after commits were made and before they were pushed, keep the worktree and tell the user its path. Remove it in every other case.

### 9. Report

One row per item:

| Issue | Target | Change | Pull request |
| --- | --- | --- | --- |
| `#<n>` and its title | The file or files | create, update or remove, in a few words | The link, or why there is none |

Under the table: the items you skipped and why, the version bumps, the checks you ran with their result, and any item that was worked from the issue alone. End with what is left for the user: review and merge the pull requests. Merging closes the issues.

## An item that needs no change

When the user decides an item is not worth a change, record it with `{TOOL} mark <entry> --dismissed --reason "<why>"`. Closing its issue is a separate, outward step: ask first, then `gh issue close <number> -R <owner/name> --reason "not planned"`.
