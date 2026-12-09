# Workflow: The session log switch

`{SKILL_DIR}` is the `setup` skill's folder.

```bash
bun --no-env-file --config=/dev/null "{SKILL_DIR}/tools/config.ts"                     # {CONFIG}
bun --no-env-file --config=/dev/null "{SKILL_DIR}/../feedback/tools/feedback.ts" check   # {CHECK}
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

Before turning the log on, pin the data folder when `{CONFIG} show` prints a `data_from` other than `ATLAS_COMPOUND_DATA`, with the folder it prints as `data`. The request is the yes; say which folder you pinned.

```bash
{CONFIG} set ATLAS_COMPOUND_DATA <absolute path>
{CHECK} --prepare <absolute path>
```

If `set` refuses the folder (git could commit it), stop, report, and leave the log off. Then:

```bash
{CONFIG} set ATLAS_COMPOUND_LOG 1     # on
{CONFIG} unset ATLAS_COMPOUND_LOG     # off
```

`set` refuses without Bun: say so, offer to install it from bun.sh, and leave the log off. Do not install it without a yes. For `log off`, `{CONFIG} show` printing `"log": false` is the check; for `log on`, step 3 is.

### 3. Check it and say what each agent needs

When the log went on, send one made-up event through the hook and look for it:

```bash
bun --no-env-file --config=/dev/null "{SKILL_DIR}/../../scripts/check-hook.ts"
```

`LOGGED` means it works. `NOT LOGGED: <why>` says what to do: do it when it is a step here, then check again. When the script is missing (skills installed without the plugin, so no hook), say the log needs the plugin.

| Agent | What it needs |
| --- | --- |
| Claude Code | Nothing more |
| Codex | Trust the plugin's hooks in `/hooks`; it asks again after an update |
| Grok | The plugin trusted; hooks run in the foreground |
| Antigravity | The plugin installed and enabled in a terminal (`agy plugin install <atlas-compound folder of a clone>`, `agy plugin enable atlas-compound`, or `agy plugin import`); hooks run in the foreground. Commands from its docs (checked 2026-12-05), not tried here |

A macOS app started from the Dock finds Bun only on its own PATH, in `~/.bun/bin` or Homebrew's folders. If the check passes in a terminal and an app logs nothing, say so.

Then run `{CONFIG} copies`. A `warning` means an agent runs two copies of this plugin (Codex and Antigravity then log each event twice): name the copies and suggest switching off the unused ones. Do not switch one off yourself.

Say where the log goes: the `logs/` folder of the data folder `show` prints as `data`. The `analytics` skill reads it.
