# Workflow: The session log switch

`{SKILL_DIR}` in this file is the `setup` skill's folder: the parent of this file's `workflows/` folder, whichever skill sent you here. That skill's SKILL.md gives the real path.

**Purpose**: turn the session and tool-call log on or off. It is off until the user turns it on.

`{CONFIG}` is the config tool:

```bash
sh "{SKILL_DIR}/tools/python.sh" "{SKILL_DIR}/tools/compound_config.py"
```

## What to say first

Explain the log in these two lines, then ask:

- It records, in files on this computer, that a session started and ended and each tool call: which tool, whether it worked, how long it took and a summary of its arguments with no free text in it (a file's path, a command's program and subcommand with its length, the length of a search pattern or of an error), plus the length of each prompt and the name of a typed command; with a notes folder configured, also the phrases searched in it, redacted, and the paths of the notes read.
- It never records the text of a prompt, a command's arguments, a tool's output or error, a file's content, an environment value or the transcript, and nothing is uploaded.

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

Before you turn it on, check that the config names the Python the hook runs: `ATLAS_COMPOUND_PYTHON`, the path of a Python 3.13 interpreter. The hook starts that interpreter by its path, never a `python` or a `uv` from the agent's `PATH`, which an activated environment could replace. When `{CONFIG} show` lists no `python`, or a `python_problem`, record one as step 5 of `workflows/setup.md` does: `{CONFIG} find-python`, then `{CONFIG} set ATLAS_COMPOUND_PYTHON <the path it printed>` after a yes, and `uv python install 3.13` first, after a yes, when it prints `NO PYTHON 3.13`. **Stop and wait.** Without it the log stays off, unless the native hook of step 4 is built, which needs no Python.

Before you turn it on, pin the data folder when `{CONFIG} show` prints a `data_from` other than `ATLAS_COMPOUND_DATA`: run the two commands of step 4 of `workflows/setup.md` with the folder `show` prints as `data`. The request to turn the log on is the yes for that folder; say which folder you pinned. If `set` refuses it (git could commit it), stop and report, and leave the log off. The log is on only over a pinned folder: `set ATLAS_COMPOUND_LOG 1` refuses while none is pinned, and `unset ATLAS_COMPOUND_DATA` refuses while the log is on. The hook never starts git and never looks for a checkout: it writes to the pinned folder. `set` asks git whether it could commit the folder, for the folder it pins and again when the log is turned on. Keep the data folder out of every checkout: after you move it or change an ignore rule near it, run `set ATLAS_COMPOUND_DATA` again.

Then confirm with `{CONFIG} show`: `"log": true` for on, `"log": false` for off. `show` reads the config file alone, which is what the hook reads. Do not confirm with `get`: it also answers from a variable the shell exports, and would say on after the key is gone.

### 3. Say what the agent needs

The switch is read by a hook of this plugin at every event, so it takes effect at once. What the hook needs depends on the agent:

| Agent | What it needs |
| --- | --- |
| Claude Code | Nothing more |
| Codex | It runs a plugin's hooks only after the user trusts them in `/hooks`, and asks again after a plugin update |
| Grok | It runs them once the plugin is trusted, in the foreground |
| Antigravity | The plugin installed and enabled, which you do in a terminal: `agy plugin install <plugin folder>` with the `atlas-compound` folder of a clone of its repository, then `agy plugin enable atlas-compound`; or `agy plugin import`, which brings over the copy Claude Code installed, skills and hooks. The plugin ships its own Antigravity manifest and hooks file. Antigravity runs the hooks in the foreground: each tool call waits for the hook. The `install` and `enable` commands come from Antigravity's documentation (checked 2026-12-05) and were not tried here |

When the log was turned on, check that an event reaches it. The script sends one made-up event through the hook, the way an agent does, looks for its line and removes it:

```bash
sh "{SKILL_DIR}/tools/python.sh" "{SKILL_DIR}/../../scripts/check_hook.py"
```

`LOGGED` means the log works. A note after it says when only the native build logs because the recorded Python no longer runs as 3.13: say it, and offer the Python step, since after a plugin update the stale build hands every event to Python and nothing is logged. `NOT LOGGED:` gives the reason and what to do (the log is off, no interpreter is recorded, the one recorded is not Python 3.13, the data folder cannot be written): say it to the user, do what it says when it is a step of this workflow, and run the check again. When the script is not there (the skills were installed without the plugin, so there is no hook either), say that the log needs the plugin itself.

Then run `{CONFIG} copies`. It lists, per agent, the enabled copies of this plugin when an agent runs two or more (two marketplaces, a user and a project install from another source). Every copy that an agent runs logs: no copy's hook steps aside for another. When it prints a `warning`, say it to the user with the copies it lists, and suggest switching off or uninstalling the ones they do not use. Do not switch one off yourself.

What each agent does with two copies:

| Agent | Two copies |
| --- | --- |
| Claude Code | Claude Code runs the hooks of one copy per plugin name, picked by load order and not by version, so each event is logged once, by a copy that may be the older one. A copy loaded with `--plugin-dir` takes the place of the installed ones and logs |
| Grok | Grok loads one copy of a plugin name, the one of highest priority, and that copy logs |
| Codex | Both log, each event twice: Codex runs the hooks of every enabled marketplace's copy |
| Antigravity | Both log, each event twice, when both are switched on. `copies` asks `agy plugin list --json` which copies are on; when agy does not answer, it lists every copy on disk and says so |

When the log was turned on, say where it goes: the `logs/` folder of the data folder that `{CONFIG} show` prints as `data`. The `analytics` skill reads the log.

### 4. Offer the native hook

Only when the log was turned on. First see whether a build is there:

```bash
sh "{SKILL_DIR}/../../scripts/build-hook.sh" --check
```

`NATIVE OK` means the native hook runs: say so, and skip the rest of this step. `NATIVE STALE` means it was built from other sources, an earlier version of the plugin: until it is built again every event goes to Python, so offer the rebuild below. `NATIVE NONE`: offer the build. The hook runs on every tool call, and its Python half adds about 70 ms to each one; a native build of the same code adds about a tenth of that. It writes the same lines; the plugin's `hook/selftest.py` checks that byte for byte. It is built here, from the plugin's own `hook/` folder, and never downloaded ready-made.

Check for cargo: `command -v cargo`, else `~/.cargo/bin/cargo`. Without it, say that the log runs on Python and works as it is, and that installing Rust (rustup.rs) and running setup again gives the native hook. Do not install Rust without the user's OK.

With cargo, say what a yes does: cargo builds the hook, the first time downloading the crates `hook/Cargo.lock` pins from crates.io unless cargo already has them, into `${XDG_CACHE_HOME:-~/.cache}/atlas/compound/hook/`, and the hook binary goes to the `<plugin version>/` folder there. Nothing is written to the plugin. **Stop and wait.** On a yes, run the script at `scripts/build-hook.sh` of the plugin's root (two folders above `{SKILL_DIR}`):

```bash
sh "{SKILL_DIR}/../../scripts/build-hook.sh"
```

It prints the binary's path, and removes what earlier builds of this version left: their file stamps and the build folder. It keeps other versions' binaries, since a copy of another version may still run. When the script is not there (the skills were installed without the plugin, so there is no hook either) or it fails, say so and that the log goes on with Python. The binary is used only while it was built from the plugin folder's own sources: after a plugin update, events go to Python until this step runs again. Then run the check of step 3 again.
