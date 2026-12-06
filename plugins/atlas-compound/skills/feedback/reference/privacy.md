# What may leave the computer

An issue and a pull request can be read by anyone when the repository is public, and by a whole team when it is private. The entry is read by the user alone: it is kept in the checkout's `.compound/.local/`, which its own `.gitignore` (one line, `*`) keeps out of Git and which sits in no plugin folder, so neither a commit nor an install of the plugin can take it (for a repository that is one plugin, in the state folder, `${XDG_STATE_HOME:-~/.local/state}/atlas/compound/repos/`). So the issue describes the pattern, and the entry keeps the case.

Two checks run before any text is posted, and they are two layers. The tool's check finds shapes: it is a set of patterns, and a private thing in a shape it does not know passes it. Yours finds meaning. Neither replaces the other.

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

It blocks, with no flag to let an item through (`push` alone also reads the repository's allow file, below):

| Rule | What it catches |
| --- | --- |
| `home-path` | A path into a home folder, in any letter case: a rooted path that starts with a `Users` or `home` folder, also under a drive mounted at `/mnt/<letter>/` and under `/var/`, then `/root/…`, `~/…`, `~name/…`, `$HOME/…`, `${HOME}/…`, `%USERPROFILE%\…`, `C:\Users\…`, a macOS temporary folder (`/var/folders/…`) and `/Volumes/…`. One path passes: `~/.config/atlas/…`, where this plugin's own config lives for everybody |
| `email` | An email address written as one, except the reserved example domains and the one no-reply address an agent signs its commits with |
| `secret` | Token shapes of common services (they start `ghp_`, `github_pat_`, `glpat-`, `sk-`, `sk_live_`, `sk_test_`, `xoxb-`, `AKIA`, `AIza`, `hf_`, `npm_`, `ntn_`, `ya29.`, `SG.` and the like), signed tokens, `Bearer` and `Authorization` values, private key headers, a value after a name that looks secret (`TOKEN=…`, `password: …`, `"apiKey": "…"`), a long opaque value after `KEY=`. A field named like a credential (a name that ends in `password`, `passwd`, `secret`, `token`, `api_key` or `credential`, or in one of them and `_key`, `_value` or `_id`) blocks with any value, however plain, when the value is quoted, when `=` follows the name with no space, or when the field stands alone on its line as YAML writes it. A quoted value blocks whatever it holds, digits included. Unquoted, a number, `true`, `false`, `null`, a reference such as `${NAME}` and a placeholder such as `<your key>` or `…` are not values here |
| `id` | A session or run id in the `8-4-4-4-12` form, a hexadecimal run of 32 characters or more such as a full commit SHA, an id that starts with `session_`, `msg_` and the like, and, with `--entry`, the session id that entry records |
| `ip` | A network address, IPv4 or IPv6, written in full or shortened with `::`, except the loopback address. Four numbers after `v`, `version` or `release` are a version |
| `url` | A link to anything that is not public code hosting, well-known public documentation or the one page an agent signs its pull requests with; any link that carries a user name; a link that cannot be read. A link starts with a scheme, with `www.` or with `//` |
| `word` | Every line of the private word list (`ATLAS_COMPOUND_SCRUB`), as whole words: in any case, with or without accents, with the parts of a phrase joined by spaces, `-`, `_` or nothing, and across a line break |
| `user` | The login name of the computer's user, the git user name and each part of it, compared like the word list. A git name made only of ordinary words blocks in its own spelling alone |
| `machine` | The machine's tag or host name and, with `--entry`, the tag of the machine that entry came from: anywhere when it is clearly an identifier (it holds a digit, `-` or `_`), and in a path or next to a host (`ssh <name>`, `<name>.local`, `user@<name>`) whatever word it is |
| `folder` | A folder name of the working path when it stands inside a path |
| `closing` | In a pull request text, a closing keyword on anything other than the issues the pull request fixes, any closing keyword in the title, and a `Closes #<n>` line that is missing from the body, stands twice, or stands only inside a fenced example, a comment or an indented code block. In a commit message, every closing keyword |

It lists under `check these`, without blocking:

| Rule | What it shows |
| --- | --- |
| `folder` | A folder name of the working path used as a plain word. Often a project or a client |
| `machine` | A machine tag that is a plain word, used as a plain word |
| `user` | A part of the git user name that is also an ordinary word, such as `will` or `mark` |
| `link` | A link to a repository other than the one the text goes to, in the `https://`, `git@host:owner/name` or bare `github.com/owner/name` form. Keep it only when that repository is public. Also an address without a scheme (`name.tld/path`) and a link with a query string |

It never reports a word that is public already or says nothing about anyone: the names of the plugins and skills in the catalog of the repository the text goes to, that repository's owner and name, and ordinary words such as `setup`, `agents` or `notes`. A plugin name from another checkout's catalog is not public here. Folder words shorter than four characters are skipped, and so is a machine tag that is an ordinary word or shorter than four characters when it stands in plain prose.

A private word list that is configured and cannot be read stops the check: fix the path in the config, do not work around it.

What it does not catch, among others: a person, a client or a project that is not on the private word list, a quote, a date, an email address written out in words, a login name with a digit after it, a short commit SHA. Those are yours.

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

The same two layers apply to everything `improve` sends out. The commits leave only through `feedback.py push`, which runs the tool's check on every commit that would be sent (its message, the names of the files it touches, and each file it adds or changes, read whole: a finding counts when the commit brings it, so a private phrase that a new line completes is seen) and on the branch name, so text that one commit adds and the next removes is still seen. It reads each commit from its raw object and its files with git's plumbing, the way git sends them, so no log or diff setting, no `.gitattributes` rule, no replacement ref and no pathspec setting of the shell changes what is read: a merge commit and a root commit are read like any other. A commit with a header the check does not read (a merged signed tag carries the tag's message and its tagger in one) stops the push, and so does a file that cannot be read as text (binary, UTF-16 or another encoding), because git would send its whole content unchecked. It pushes only to the repository the change is for, the one the url of `origin` names as written, and only to GitHub itself: an https address of github.com, or an ssh host whose configuration (`ssh -G`) leads to github.com. It refuses an ssh alias or a `Host` entry that leads to another server, a push over ssh while git is set to run a command of its own in place of `ssh` (`core.sshCommand`, `GIT_SSH_COMMAND`, `GIT_SSH`: unset it for the push, or give `origin` its https address), and a `url.<base>.insteadOf` or `pushInsteadOf` rule of the git configuration that would send it elsewhere, and refuses when that repository's default branch is not at the commit the checkout's `origin/<base>` names: git sends whatever the repository lacks, so the commits in between would go unchecked. It never pushes to the default branch, never by force, and sends no tag and no submodule. The pull request opens only through `feedback.py pr`, which checks its title, its body, with exactly one `Closes #<n>` line per issue, and the names of its head and base branches, and sends that text and no other. When the repository is not private, each of the two first shows what would go out, for `push` each commit's full message and every line it adds, and waits for the user's OK to exactly that.

A commit carries the git identity the user configured, the author's and the committer's name and email, like any commit they push. The tool shows that identity before a push to a repository that is not private. It does not block it and does not change it.

The entry's private context is input for understanding the problem. It never becomes text in the change, an example in a skill, a test fixture or a comment.

## The allow file

`push` reads one more file: `.compound/allow` at the root of the checkout, committed like any other file of the repository. It lists what the check finds there that is not private: a host (`help.obsidian.md`), which lets links to that host through, or a literal string (`~/brain`, a hash in a lockfile), which lets a finding through when its text is exactly that string, a final `.`, `,`, `;` or `:` aside. One entry per line, and a line that starts with `#` is a comment. No pattern, no wildcard.

- It never lets through a credential, a word of the private list, the name of the user or of a machine, an email address, a folder name of the working path, a closing keyword, the session id an entry records, a link with a user part or one that cannot be read, or a home path that names its user (`/Users/<name>/…`, `~<name>/…`). A line of the file that holds one of these is not applied, and `push` lists it by its line number alone.
- It is read as the default branch on GitHub has it (`origin/<base>`): an entry that the pushed commits add or change applies from the next push on, never to the push that brings it, and the commits that add it go through the check like any other.
- `push` lists every entry that applies, in full, before its findings and what would go out, and the code of the user's OK stands for those entries too.
- `save` and `pr` do not read it: an issue and a pull request text never need a documentation link the check refuses.

## Limits

What the tool does not guard against, because it comes from your own setup or from people with access to the repository:

- The repository's own pre-push hook, a Git LFS hook included: it runs as on any push you make, and can upload content of its own.
- Another session that commits to a reused worktree between the push and the cleanup: the cleanup can delete the branch that holds that commit.
- A teammate who moves the remote branch between the push and the pull request: the pull request shows the branch as it is then.
- The code that stands for the user's OK is printed to the agent that runs the tool, which could pass it back without asking. It guards against a send nobody looked at, not against an agent that means to skip the question.
- An ssh command of your own (`core.sshCommand`, `GIT_SSH_COMMAND`) that does not read the ssh configuration as `ssh -G` does, or that connects elsewhere: the push goes where that command connects. The check asks `ssh -G` with the user and the port of the push address, as git connects, and not through that command.
- A file with one very long line of dotted words (a few hundred KB of `a.a.a…`) takes the link rules tens of seconds: the check is slow there, not wrong.
- A worktree you made by hand at `improve`'s own temporary path (`<folder>/change` under `${TMPDIR:-/tmp}`), on a branch that matches the issue: `improve` takes it for its own, goes on from it and removes it with its branch after the push.
- The preview before a push to a repository that is not private lists the lines each commit adds, not the lines it removes or a change of a file's mode: a commit that only does those shows its file names and no line.
- `improve`'s first reads of `origin` (`ls-remote`, `fetch`) go to the address a `url.<base>.insteadOf` rule makes of it, before the push gate compares that address with the one written: a read, which sends nothing private.
