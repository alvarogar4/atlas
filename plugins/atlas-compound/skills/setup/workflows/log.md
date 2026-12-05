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

Before you turn it on, pin the data folder when `{CONFIG} show` prints a `data_from` other than `ATLAS_COMPOUND_DATA`: run the two commands of step 4 of `workflows/setup.md` with the folder `show` prints as `data`. The request to turn the log on is the yes for that folder; say which folder you pinned. If `set` refuses it (git could commit it), stop and report, and leave the log off. The hook never starts git and never looks for a checkout: it writes to the pinned folder, or to the state folder when nothing is pinned, and trusts the config. `set` is where git is asked, once, whether it could commit the folder: `set ATLAS_COMPOUND_DATA` for the folder it pins, and `set ATLAS_COMPOUND_LOG 1` for the folder the log would use, which refuses to turn the log on over a state folder Git could commit.

Then confirm with `{CONFIG} show`: `"log": true` for on, `"log": false` for off. `show` reads the config file alone, which is what the hook reads. Do not confirm with `get`: it also answers from a variable the shell exports, and would say on after the key is gone.

### 3. Say what the agent needs

The switch is read by a hook of this plugin at every event, so it takes effect at once. What the hook needs depends on the agent:

| Agent | What it needs |
| --- | --- |
| Claude Code | Nothing more |
| Codex | It runs a plugin's hooks only after the user trusts them in `/hooks`, and asks again after a plugin update |
| Grok | It runs them once the plugin is trusted, in the foreground |
| Antigravity | The plugin installed and enabled, which you do in a terminal: `agy plugin install <plugin folder>` with the `atlas-compound` folder of a clone of its repository, then `agy plugin enable atlas-compound`; or `agy plugin import`, which brings over the copy Claude Code installed, skills and hooks. The plugin ships its own Antigravity manifest and hooks file. Antigravity runs the hooks in the foreground: each tool call waits for the hook. The `install` and `enable` commands come from Antigravity's documentation (checked 2026-12-05) and were not tried here |

When the log was turned on, run `{CONFIG} copies`. It lists, per agent, the enabled copies of this plugin when an agent runs two or more (two marketplaces, a user and a project install from another source), and which copy logs: each event is logged once, by the newest copy, and the others step aside. When it prints a `warning`, say it to the user with the copies it lists, and suggest switching off or uninstalling the ones they do not use. Do not switch one off yourself. A copy loaded with `--plugin-dir` is not in any agent's records, so it is not listed.

The copies decide each on its own, from what it reads, so a few cases still log an event twice or not at all. Say them when the user has two copies: a `--plugin-dir` copy next to an installed one logs too (twice); in Antigravity every copy in its plugin folders counts, switched on or not, because where it records that is not known, so a newer copy that is switched off but left in place silences the others (uninstall it instead); and Codex is taken to run the newest version in its cache of each marketplace.

When the log was turned on, say where it goes: the `logs/` folder of the data folder that `{CONFIG} show` prints as `data`. The `analytics` skill reads the log.

### 4. Offer the native hook

Only when the log was turned on. The hook runs on every tool call, and its Python half adds about 70 ms to each one; a native build of the same code adds about a tenth of that. It writes the same lines; the plugin's `hook/selftest.py` checks that byte for byte. It is built here, from the plugin's own `hook/` folder, and never downloaded ready-made.

Check for cargo: `command -v cargo`, else `~/.cargo/bin/cargo`. Without it, say that the log runs on Python and works as it is, and that installing Rust (rustup.rs) and running setup again gives the native hook. Do not install Rust without the user's OK.

With cargo, say what a yes does: cargo builds the hook, the first time downloading the crates `hook/Cargo.lock` pins from crates.io unless cargo already has them, into `${XDG_CACHE_HOME:-~/.cache}/atlas/compound/hook/`, and the hook binary goes to the `<plugin version>/` folder there. Nothing is written to the plugin. **Stop and wait.** On a yes, run the script at `scripts/build-hook.sh` of the plugin's root (two folders above `{SKILL_DIR}`):

```bash
sh "{SKILL_DIR}/../../scripts/build-hook.sh"
```

It prints the binary's path. When the script is not there (the skills were installed without the plugin, so there is no hook either) or it fails, say so and that the log goes on with Python. The binary is used only while it was built from the plugin folder's own sources: after a plugin update, events go to Python until this step runs again.
