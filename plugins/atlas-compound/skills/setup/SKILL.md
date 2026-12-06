---
name: setup
description: Configures atlas-compound in the Atlas config file (plugin source checkouts, machine tag, data folder, session log switch), offers Claude Code's or Antigravity's status line, and checks GitHub access, Bun and DuckDB. Use for "set up atlas-compound", "configure compound", "add a plugin checkout for feedback", "turn the session log on", "turn the session log off", "add the status line", "why does feedback say no checkout is configured". Not for setting up the knowledge base (the second-brain skill).
---

# Setup

**Brain level: none.** Do not load `second-brain` for this skill.

`{SKILL_DIR}` in this skill's files is `${CLAUDE_SKILL_DIR}`; where an agent leaves that unfilled, use the folder this SKILL.md was loaded from.

| The request | Read |
| --- | --- |
| Set up or review the configuration, add a checkout, change the machine tag or the data folder | `workflows/setup.md` |
| `log on`, `log off`, or what the log records | `workflows/log.md` |

The tools run on [Bun](https://bun.sh):

```bash
bun --no-env-file --config=/dev/null "${CLAUDE_SKILL_DIR}/tools/config.ts" show
bun --no-env-file --config=/dev/null "${CLAUDE_SKILL_DIR}/../feedback/tools/feedback.ts" check
```

The two flags keep a `.env` and a `bunfig.toml` of the folder you are in out of every tool. `show` lists the keys; `workflows/setup.md` names each at its step.

## Rules

- **Write only what the user confirms, one thing at a time.** Setup writes config keys, the data folder, `<plugin>/.compound/README.md` and `<checkout>/.compound/.local/` (both through `check --prepare`, with confirmed paths only), and on request the one `statusLine` key through `config.ts statusline`. Never an instruction file or any other setting. **Stop and wait** at each question; with nobody to answer, report the state and the first question and write nothing.
- **Change the config only with `set` or `unset`.** Read it with `show`, which reads the file alone; `get` also answers from an exported variable. Never open the file with another command: it holds other tools' keys.
- **`CONFIG NOT READABLE` stops everything.** Report it; never fall back to defaults.
- **Main checkouts only.** Never add a linked worktree or a copy in an agent's plugin store.
- **Install, disable and remove nothing yourself.** Report a missing tool with how to install it.

Outside Claude Code, `/atlas-compound:feedback` means the skill after the colon. Ask one question at a time.
