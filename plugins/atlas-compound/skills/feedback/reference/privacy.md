# What may leave the computer

An issue and a pull request can be read by anyone when the repository is public, and by a whole team when it is private. The entry in `.local/` is read by the user alone. So the issue describes the pattern, and the entry keeps the case.

Two checks run before any text is posted. The tool's check finds shapes. Yours finds meaning. Neither replaces the other.

## What goes where

| In the issue or the pull request | In the private entry only |
| --- | --- |
| A title that names the component and the behavior | The user's observation, word for word |
| What went wrong, as a pattern anyone could meet | What was being worked on, and for whom |
| What was expected instead | The agent, the working folder, the git SHA, the session id |
| The plugin, the component and the category | Quotes, file names, paths, the exact output |
| The marker the tool adds | The workflows seen in the session, the analysis, the machine |

## The tool's check

`feedback.py scrub <file>` runs it on any text; `save` runs it on the title and the body of the issue.

It blocks, with no flag to let an item through:

| Rule | What it catches |
| --- | --- |
| `home-path` | A path into a home folder, in the macOS, Linux or Windows form, or one that starts with `~/` |
| `email` | An email address, except the reserved example domains and the one no-reply address an agent signs its commits with |
| `secret` | Token shapes of the common services, `Bearer` values, private key headers, a value after a name that looks secret, a long opaque value after `KEY=` |
| `id` | A session or run id in the `8-4-4-4-12` form, a long hexadecimal run such as a full commit SHA, an id that starts with `session_`, `msg_` and the like |
| `ip` | A network address, except the loopback address |
| `url` | A link to anything that is not public code hosting, well-known public documentation or the one page an agent signs its pull requests with, and any link that carries a user name |
| `word` | Every line of the private word list (`ATLAS_COMPOUND_SCRUB`), as whole words in any case |
| `user` | The login name of the computer's user and the git user name, whole or in part |
| `machine` | The machine's tag or host name when it is clearly an identifier (it holds a digit, `-` or `_`), or when it stands in a path or next to a host (`ssh <name>`, `<name>.local`, `user@<name>`) |
| `folder` | A folder name of the working path when it stands inside a path |
| `closing` | In a pull request text, a closing keyword on anything other than the issues the pull request fixes |

It lists under `check these`, without blocking:

| Rule | What it shows |
| --- | --- |
| `folder` | A folder name of the working path used as a plain word. Often a project or a client |
| `machine` | A machine tag that is a plain word, used as a plain word |
| `link` | A link to a repository other than the one the text goes to. Keep it only when that repository is public |

It never reports a word that is public already or says nothing about anyone: the names of the plugins and skills in the configured catalogs, the target repository's owner and name, and ordinary words such as `setup`, `agents` or `notes`. Machine and folder words shorter than four characters are skipped.

A private word list that is configured and cannot be read stops the check: fix the path in the config, do not work around it.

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

The same two checks apply to everything `improve` sends out: the title and the body of the pull request, every commit message and the branch name. The entry's private context is input for understanding the problem. It never becomes text in the change, an example in a skill, a test fixture or a comment.
