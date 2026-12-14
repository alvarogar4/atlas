# What may leave the computer

Anyone can read an issue or a pull request in a public repository, and the whole team in a private one. The entry stays on this computer, out of Git and of every plugin folder, with credentials as `[redacted]`. So the issue describes the pattern and the entry keeps the case.

## The tool's check

`feedback.ts scrub <file>` runs it on any text; `save`, `push` and `pr` run it on exactly what they send. It blocks home-folder paths, email addresses, credentials, the words of the private word list, and in a commit a file that is not text. In a pull request body it blocks a closing keyword on anything but the issues it fixes and a `Closes #<n>` line that is missing or doubled (`scrub --no-closing` blocks every closing keyword). No flag lets an item through.

The word list (`ATLAS_COMPOUND_SCRUB` in the config, plus the list an exported `ATLAS_COMPOUND_SCRUB` adds) holds the user's login, machine names, clients and private projects, matched as whole words in any case or spelling variant. A configured list that cannot be read stops the check: fix its path in the config.

## Your check

The tool cannot judge meaning. Read the title and body against each row: could a stranger learn who, where, when or for whom?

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

Paths inside the plugin are fine: `skills/tidy-notes/SKILL.md` tells the fixer where to look and a stranger nothing. Write what any user of the plugin would see ("When a list has nested bullets, the skill drops the nested ones"), not the case that showed it. When the fix needs the private detail, name its kind: "the entry on the reporter's machine has the file that shows it".

## Pull requests, commits and branches

Both checks cover everything `improve` sends: `push` checks every commit (message, author and committer, file names, added lines) and the branch name, `pr` the title, the body and both branch names. The entry's private context never becomes text in the change, an example, a test fixture or a comment.

## Your review before it leaves

For a repository that is not private, `save`, `push`, `pr` and `edit-issue` print exactly what they would send, with a code, and send nothing until they run again with `--public-ok <code>`. Give that OK yourself, after reading every piece you wrote (title, body, commit messages, added lines, file names, branch name) against your check. The target repository and a public commit identity, such as GitHub's no-reply address, are expected there. A line that fails is a rewrite, with a new code to review. A line you are unsure of goes to the user: show it and wait for their OK.
