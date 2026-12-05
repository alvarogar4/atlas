# Workflow: The session log switch

`{SKILL_DIR}` in this file is the `setup` skill's folder: the parent of this file's `workflows/` folder, whichever skill sent you here. That skill's SKILL.md gives the real path.

**Purpose**: turn the session and tool-call log on or off. It is off until the user turns it on.

`{CONFIG}` is the config tool:

```bash
uv run --no-project --quiet python -I "{SKILL_DIR}/tools/compound_config.py"
```

## What to say first

Explain the log in these two lines, then ask:

- It records, in files on this computer, that a session started and ended and each tool call: which tool, whether it worked, how long it took and a short redacted summary of its arguments (a file's path, a command line, a search pattern, the first line of a failed command's error), plus the length of each prompt and the name of a typed command; with a notes folder configured, also the phrases searched in it and the paths of the notes read.
- It never records the text of a prompt, a tool's output, a file's content, an environment value or the transcript, and nothing is uploaded.

## Process

### 1. Read the request

| The request | Do |
| --- | --- |
| `log on` | Step 2, on. The request is the confirmation |
| `log off` | Step 2, off. The request is the confirmation |
| The log step of the setup workflow, or a question about the log | Say the two lines above and the current state (`{CONFIG} show` prints `"log": true` when it is on), then ask on or off. **Stop and wait.** |

### 2. Write the switch

```bash
{CONFIG} set ATLAS_COMPOUND_LOG 1     # on
{CONFIG} unset ATLAS_COMPOUND_LOG     # off: the key is removed
```

Before you turn it on, pin the data folder when `{CONFIG} show` prints a `data_from` other than `ATLAS_COMPOUND_DATA`: run the two commands of step 4 of `workflows/setup.md` with the folder `show` prints as `data`. The request to turn the log on is the yes for that folder; say which folder you pinned. If `set` refuses it (git could commit it), stop and report, and leave the log off. The hook never starts git and never looks for a checkout: it writes to the pinned folder, or to the state folder when nothing is pinned, and trusts the config. `set` is where git is asked, once, whether it could commit the folder.

Then confirm with `{CONFIG} show`: `"log": true` for on, `"log": false` for off. `show` reads the config file alone, which is what the hook reads. Do not confirm with `get`: it also answers from a variable the shell exports, and would say on after the key is gone.

### 3. Say what the agent needs

The switch is read by a hook of this plugin at every event, so it takes effect at once. What the hook needs depends on the agent:

| Agent | What it needs |
| --- | --- |
| Claude Code | Nothing more |
| Codex | It runs a plugin's hooks only after the user trusts them in `/hooks`, and asks again after a plugin update |
| Grok | It runs them once the plugin is trusted, in the foreground |

When the log was turned on, say where it goes: the `logs/` folder of the data folder that `{CONFIG} show` prints as `data`. The `analytics` skill reads the log.
