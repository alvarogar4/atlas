# Workflow: The session log switch

`{SKILL_DIR}` in this file is the `setup` skill's folder. `{CONFIG}` is:

```bash
sh "{SKILL_DIR}/tools/python.sh" "{SKILL_DIR}/tools/compound_config.py"
```

The log is off until the user turns it on. Explain it in two lines before asking:

- It records, in files on this computer, that a session started and ended, each prompt and each tool call: which tool, whether it worked, how long it took and its arguments (a shell command, a path, a search pattern, the start of an error), each cut short and with every credential replaced by `[redacted]`; with a notes folder configured, also the phrases searched in it and the notes read.
- It never records a tool's output, a file's content or the transcript, and nothing is uploaded.

### 1. Read the request

| The request | Do |
| --- | --- |
| `log on` or `log off` | Step 2. The request is the confirmation |
| The setup workflow's log step, or a question | Say the two lines and the state (`{CONFIG} show` prints `"log": true` when on), then ask. **Stop and wait.** |

### 2. Write the switch

```bash
{CONFIG} set ATLAS_COMPOUND_LOG 1     # on
{CONFIG} unset ATLAS_COMPOUND_LOG     # off
```

The hook runs on Bun. `set` refuses when there is none on PATH or in `~/.bun/bin`: say so, offer to install it from bun.sh, and leave the log off. Do not install it without a yes.

Before turning it on, pin the data folder when `{CONFIG} show` prints a `data_from` other than `ATLAS_COMPOUND_DATA`: run the two commands of step 4 of `workflows/setup.md` with the folder `show` prints as `data`. The request is the yes; say which folder you pinned. If `set` refuses it (git could commit it), stop, report, and leave the log off.

Confirm with `{CONFIG} show` (`"log": true` or `false`), never with `get`, which also answers from an exported variable.

### 3. Check it and say what each agent needs

When the log went on, send one made-up event through the hook and look for it:

```bash
sh "{SKILL_DIR}/tools/python.sh" "{SKILL_DIR}/../../scripts/check_hook.py"
```

`LOGGED` means it works. `NOT LOGGED: <why>` says what to do: do it when it is a step here, then check again. When the script is missing (skills installed without the plugin, so no hook), say the log needs the plugin.

| Agent | What it needs |
| --- | --- |
| Claude Code | Nothing more |
| Codex | Trust the plugin's hooks in `/hooks`; it asks again after an update |
| Grok | The plugin trusted; hooks run in the foreground |
| Antigravity | The plugin installed and enabled in a terminal: `agy plugin install <the atlas-compound folder of a clone>` then `agy plugin enable atlas-compound`, or `agy plugin import` to bring over Claude Code's copy. Hooks run in the foreground. These commands come from its docs (checked 2026-12-05) and were not tried here |

An app started from the macOS Dock finds Bun only in `~/.bun/bin` or on its own PATH. When the check passes in a terminal and an app logs nothing, say so.

Then run `{CONFIG} copies`. When it prints a `warning`, an agent runs two copies of this plugin and each event may be logged twice (Codex and Antigravity run every enabled copy; Claude Code and Grok run one): tell the user which copies, and suggest switching off the ones they do not use. Do not switch one off yourself.

Say where the log goes: the `logs/` folder of the data folder `show` prints as `data`. The `analytics` skill reads it.
