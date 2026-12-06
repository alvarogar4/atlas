---
name: setup
description: Configures atlas-compound in the Atlas config file, with the plugin source checkouts that feedback and evals work on, this machine's tag, the data folder and the session log switch, offers Claude Code's or Antigravity's status line, and checks GitHub access and DuckDB. Use for "set up atlas-compound", "configure compound", "add a plugin checkout for feedback", "turn the session log on", "turn the session log off", "add the status line", "why does feedback say no checkout is configured". Not for setting up the knowledge base (the second-brain skill).
---

# Setup

Everything atlas-compound needs to know sits in the Atlas config file, as a handful of keys. This skill shows what is set, proposes what is missing and writes only what the user confirms. It can be run again at any time.

**Brain level: none.** This skill needs no brain and no project context: do not load `second-brain` for it.

## What it writes and reads

It writes these things, each only after the user's OK to that thing, and nothing else:

- keys in the Atlas config file;
- `<plugin>/.compound/README.md` in each plugin of a checkout the user confirmed, for the user to commit: the folder where a plugin keeps what it shares with the loop (its analytics views, its eval cases). Setup never commits it, and an existing README is kept. Preparing a checkout also makes its private folder, `<checkout>/.compound/.local/`, with a `.gitignore` of one line, `*`, that keeps it out of Git and needs no commit;
- the data folder the user confirmed;
- in Claude Code or Antigravity, when the user asks for the status line, the one key `statusLine` in that agent's user settings, through `compound_config.py statusline on` (`statusline on antigravity` for Antigravity's `~/.gemini/antigravity-cli/settings.json`; `off` removes it).
- when the user says yes to the native log hook, its build in `${XDG_CACHE_HOME:-~/.cache}/atlas/compound/hook/`, through the plugin's `scripts/build-hook.sh`.

It reads the config through its own tool, the catalog and the git state of each checkout, the state of `gh`, and, to propose checkouts, the list of local marketplaces the user's Claude Code keeps. It reads no other file of an agent, apart from Claude Code's or Antigravity's user settings when the user asks for the status line.

**`{SKILL_DIR}`** in this skill's files is this skill's own folder: `${CLAUDE_SKILL_DIR}`. If that still reads as a variable name (agents other than Claude Code do not fill it in), use the folder this SKILL.md was loaded from. Claude Code prints it as "Base directory for this skill".

## What to read

| What the user wants | Read |
| --- | --- |
| Set up or review the whole configuration, add a checkout, change the machine tag or the data folder | `workflows/setup.md` |
| `log on`, `log off`, or a question about what the log records | `workflows/log.md` |

## The tools

The config is read and written one key at a time, through this skill's own tool. The state of the checkouts comes from the feedback tool, in the `feedback` skill next to this one:

```bash
sh "${CLAUDE_SKILL_DIR}/tools/python.sh" "${CLAUDE_SKILL_DIR}/tools/compound_config.py" show
sh "${CLAUDE_SKILL_DIR}/tools/python.sh" "${CLAUDE_SKILL_DIR}/../feedback/tools/feedback.py" check
```

If a command still starts with a `${...}` placeholder (agents other than Claude Code do not fill it in), put the folder this SKILL.md was loaded from in its place. Both need [uv](https://docs.astral.sh/uv/).

## The keys

| Key | What it holds |
| --- | --- |
| `ATLAS_COMPOUND_REPO` | A checkout of a plugin source repository. One line per checkout, each added with `set ... --add`. Feedback, improvements and eval results for a plugin belong to the checkout whose catalog lists it; their private part is kept in the checkout's `.compound/.local/`, which Git ignores |
| `ATLAS_MACHINE` | The tag of this machine in every record and path. Default: a random tag kept in the state folder's `machine-id` |
| `ATLAS_COMPOUND_DATA` | Where the session log and other data that belongs to no single plugin are kept |
| `ATLAS_COMPOUND_LOG` | `1` turns the session and tool-call log on |
| `ATLAS_COMPOUND_PYTHON` | The Python 3.13 interpreter the tools and the log hook run, as `compound_config.py find-python` names it |
| `ATLAS_COMPOUND_CASES` | Optional. A folder of private eval case files |
| `ATLAS_COMPOUND_SCRUB` | Optional. A private file of words that must never reach an issue or a pull request, one per line |

## Rules

- **No instruction file and no settings file.** Never read or write an instruction file (`CLAUDE.md`, `AGENTS.md`) or an agent's settings file for this. The one exception is the status line, and only through `compound_config.py statusline`, which changes that one key and nothing else. `compound_config.py copies` reads the agents' plugin records and the `enabledPlugins` of their settings, and changes nothing. Every change to the config is one `compound_config.py set` or `unset`, and every read is `show` or `get`: never open the config file with another command, since it holds other tools' keys too.
- **Show first, change on a yes.** Show what is set, propose what is missing, and write a key only after the user confirms that key. The `.compound/` README and the data folder are written by `check --prepare <path>`, which you run only with the paths the user confirmed. **Stop and wait** at each question. When nobody can answer, report the state and the first question and write nothing.
- **What the file says, not what the shell says.** After a change, confirm it with `show`, which reads the config file alone. `get` also answers from a variable the shell exports.
- **A config that cannot be read stops everything.** A line that starts `CONFIG NOT READABLE` means the file is there and nobody knows what it says. Report it and stop: never fall back to defaults.
- **Main checkouts only.** A linked git worktree is never added: add the main checkout it belongs to. An installed copy inside an agent's plugin store is never a source.
- **Install nothing and disable nothing on your own.** A missing tool is reported with how to install it. Another plugin is never disabled or removed from here.

## Outside Claude Code

Names such as `/atlas-compound:feedback` are Claude Code names: elsewhere, use the skill after the colon, and find a sibling skill of this plugin next to this one (`../<skill>/`). Ask the user with your question tool if you have one, otherwise in plain text, one question at a time.
