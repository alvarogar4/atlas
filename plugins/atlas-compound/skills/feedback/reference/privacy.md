# What may leave the computer

An issue and a pull request can be read by anyone when the repository is public, and by a whole team when it is private. The entry is read by the user alone: it is kept in the checkout's `.compound/.local/`, which its own `.gitignore` (one line, `*`) keeps out of Git and which sits in no plugin folder, so neither a commit nor an install of the plugin can take it (for a repository that is one plugin, in the state folder, `${XDG_STATE_HOME:-~/.local/state}/atlas/compound/repos/`). So the issue describes the pattern, and the entry keeps the case, with every credential in it replaced by `[redacted]`.

Two checks run before any text is posted, and they are two layers. The tool's check finds shapes: it is a set of patterns. Yours finds meaning, so read the whole text yourself before it is posted. Neither replaces the other.

## What goes where

| In the issue or the pull request | In the private entry only |
| --- | --- |
| A title that names the component and the behavior | The user's observation, word for word |
| What went wrong, as a pattern anyone could meet | What was being worked on, and for whom |
| What was expected instead | The agent, the working folder, the git SHA, the session id |
| The plugin, the component and the category | Quotes, file names, paths, the exact output |
| The marker the tool adds | The workflows seen in the session, the analysis, the machine |

## The tool's check

`feedback.py scrub <file>` runs it on any text. `save` runs it on the title and the body of the issue, `push` on every commit of an improvement and `pr` on the title and the body of its pull request. Each checks the text exactly as it is sent, comments included.

It blocks, with no flag to let an item through:

| Rule | What it catches |
| --- | --- |
| `home-path` | A path into a home folder that names its user, in any letter case: a rooted path that starts with a `Users` or `home` folder, also under a drive mounted at `/mnt/<letter>/` and under `/var/`, then `~name/…` and `C:\Users\…` |
| `email` | An email address written as one, except the reserved example domains, `git@` a code host, and the one no-reply address an agent signs its commits with |
| `secret` | Token shapes of common services (they start `ghp_`, `github_pat_`, `glpat-`, `sk-`, `sk_live_`, `sk_test_`, `xoxb-`, `AKIA`, `AIza`, `hf_`, `npm_`, `ntn_`, `ya29.`, `SG.` and the like), signed tokens, `Bearer` and `Authorization` values, private key headers, a password in a link (`https://user:password@host`), a value after a name that looks secret (`TOKEN=…`, `password: …`, `"apiKey": "…"`), a long opaque value after `KEY=`. A field named like a credential (a name that ends in `password`, `passwd`, `secret`, `token`, `api_key` or `credential`, or in one of them and `_key`, `_value` or `_id`) blocks with any value, however plain, when the value is quoted, when `=` follows the name with no space, or when the field stands alone on its line as YAML writes it. A quoted value blocks whatever it holds, digits included. Unquoted, a number, `true`, `false`, `null`, a reference such as `${NAME}` and a placeholder such as `<your key>` or `…` are not values here |
| `word` | Every line of the private word list (`ATLAS_COMPOUND_SCRUB`), as whole words: in any case, with or without accents, with the parts of a phrase joined by spaces, `-`, `_` or nothing, and across a line break |
| `closing` | In a pull request body, a closing keyword on anything other than the issues the pull request fixes, and a `Closes #<n>` line that is missing or stands twice. With `scrub --no-closing`, every closing keyword |

Put on the private word list what you never want in an issue or a pull request: your login, your machines' names, your clients and your private projects.

A private word list that is configured and cannot be read stops the check: fix the path in the config, do not work around it.

A person, a client or a project that is not on the private word list, a quote and a date are yours to find: see your check, below.

## Your check

Read the title and the body once for each row. The question is always the same: could a stranger learn who, where, when or for whom from this?

| Look for | Rewrite as |
| --- | --- |
| A person's name, a handle, a role that points at one person | "the user", "a reviewer", or nothing |
| A client, a company, a team, a product that is not public | "a client project", "another team's repository" |
| A project, a repository, a branch or a folder name from the session | "a project", "the working repository" |
| A sentence copied from the session: the user's words, a prompt, an answer, a file's content | Your own description of what it showed |
| A file name or a path outside the plugin itself | "a note file", "a configuration file" |
| A date, a time or an event that identifies a meeting, a call or a deadline | "during a review", or nothing |
| Numbers that identify: an invoice, a ticket, an order, an account | Nothing |
| A login, a machine name, a network address, a session or run id | Nothing |
| A link to a repository, a document or a tool that is not public | A description of what it is |
| What the task was about, when the subject itself is private | The kind of task: "while tidying a note", "during a code review" |

Paths inside the plugin itself are fine and useful: `skills/tidy-notes/SKILL.md` tells the fixer where to look and tells a stranger nothing.

## The generic pattern

Describe what any user of the plugin would see, in the first person, without the case that showed it.

> Too specific: "When I sorted the supplier list for the spring order, the skill dropped the three sub-items under the second supplier."
>
> Generic: "When a list has nested bullets, the skill sorts the top level and drops the nested ones."

If the generic sentence cannot be understood without the private detail, the detail belongs in the entry and the issue says what kind of detail it is: "the entry on the reporter's machine has the file that shows it".

## Pull requests, commits and branches

The same two layers apply to everything `improve` sends out. The commits leave only through `feedback.py push`, which runs the tool's check on every commit that would be sent (its message, the names of the files it touches and the lines it adds) and on the branch name, so text that one commit adds and the next removes is still seen. It pushes to `origin` of the checkout the change is for, never to the default branch, never by force, and sends no tag and no submodule. The pull request opens only through `feedback.py pr`, which checks its title, its body, with exactly one `Closes #<n>` line per issue, and the names of its head and base branches, and sends that text and no other. When the repository is not private, each of the two first shows what would go out, for `push` each commit's full message and every line it adds, and waits for the user's OK to exactly that.

A commit carries the git identity the user configured, the author's and the committer's name and email, like any commit they push. The tool shows that identity before a push to a repository that is not private. It does not block it and does not change it.

The entry's private context is input for understanding the problem. It never becomes text in the change, an example in a skill, a test fixture or a comment.

## Your setup

How a push behaves with your own setup and your team:

- A push runs the repository's own hooks, a pre-push hook and Git LFS included, as any push you make does.
- The agent you run the skill in shows you what would go out and asks for your OK: read it before you answer.
- The preview before a push to a repository that is not private lists each commit's full message, the files it touches and every line it adds.
