# What may leave the computer

Issues and pull requests can be read by anyone in a public repository and by the whole team in a private one. The entry stays on this computer, out of Git and of every plugin folder, with credentials as `[redacted]`. So the issue describes the pattern and the entry keeps the case.

## The tool's check

`feedback.ts scrub <file>` runs it on any text; `save`, `push` and `pr` run it on exactly the text they send. It blocks, and no flag lets an item through:

| Rule | Blocks |
| --- | --- |
| `home-path` | A path into a named user's home folder |
| `email` | An email address |
| `secret` | Credentials: service tokens, signed tokens, `Bearer` and `Authorization` values, private keys, a password in a link, a value under a credential-like name |
| `word` | Every line of the private word list (`ATLAS_COMPOUND_SCRUB` in the config, plus the list an exported `ATLAS_COMPOUND_SCRUB` adds), as whole words in any case or spelling variant |
| `closing` | In a pull request body, a closing keyword on anything other than the issues it fixes, and a `Closes #<n>` line that is missing or stands twice. `scrub --no-closing` blocks every closing keyword |
| `unreadable` | In a commit, a file that is not UTF-8 or UTF-16 text |

The word list holds what must never appear in an issue or a pull request: the user's login, machine names, clients and private projects. A configured list that cannot be read stops the check: fix its path in the config, do not work around it.

## Your check

Read the title and body once per row, asking: could a stranger learn who, where, when or for whom?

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

Paths inside the plugin are fine: `skills/tidy-notes/SKILL.md` tells the fixer where to look and a stranger nothing.

Describe what any user of the plugin would see, in the first person, without the case that showed it:

> Too specific: "When I sorted the supplier list for the spring order, the skill dropped the three sub-items under the second supplier."
>
> Generic: "When a list has nested bullets, the skill sorts the top level and drops the nested ones."

When the generic sentence needs the private detail, name the kind of detail: "the entry on the reporter's machine has the file that shows it".

## Pull requests, commits and branches

The same two checks apply to everything `improve` sends: `feedback.ts push` checks every commit (message, author and committer, file names, added lines) and the branch name, and `pr` the title, the body (one `Closes #<n>` line per issue) and both branch names. The entry's private context is for understanding the problem: it never becomes text in the change, an example, a test fixture or a comment.

## Your review before it leaves

For a repository that is not private, `save`, `push`, `pr` and `edit-issue` print exactly what they would send, with a code, and send nothing until they run again with `--public-ok <code>`. You give that OK yourself, after this review:

- Read the text you wrote against every row of your check: the title, the body, each commit message, the added lines, the file names and the branch name.
- The repository it goes to and the commits' author and committer lines are expected there, not private detail, as long as the identity is a public one such as GitHub's no-reply address.
- A line that fails is a rewrite: run the command again, and review the new text and its new code. A line you are unsure of goes to the user: show it and wait for their OK.
