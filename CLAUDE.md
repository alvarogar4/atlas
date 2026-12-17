# Atlas marketplace

This repo is a Claude Code plugin marketplace with seven plugins. It holds method only. The plugins also load as standard Agent Skills in other agents.

## Layout

| Path | What |
| --- | --- |
| `.claude-plugin/marketplace.json` | The catalog: seven entries, each `./plugins/<name>` |
| `plugins/atlas-core` | `second-brain`, `driver`, `strategy`; agents `researcher`, `critic`, `digest`, `gather`, `reconciler`; `skills/driver/tools/reconcile.sh`, the reconciler's git and GitHub steps, with its tests (`bun test` in that folder); the QMD refresh hook; `.compound/` holds its eval suites, its analytics view (how agents look things up) and that view's test: `bun test` in `.compound/tools` |
| `plugins/atlas-writing` | `humanizer`, `translator` |
| `plugins/atlas-marketing` | `brand`, `editorial`, `content`, `content-review`; agent `content_reviewer`. Depends on `atlas-writing` |
| `plugins/atlas-media` | `images`, `diagrams`, `video` |
| `plugins/atlas-customers` | `calls`, `customer-success`, `sales` |
| `plugins/atlas-compound` | `setup`, `feedback`, `improve`, `status`, `evals`, `analytics`, `memory-review`; the session and tool-call log hook (`scripts/log/`); `commands/` holds five commands that each run one flow of a skill. Runs eval trials and judge votes as atlas-agents jobs. Works on any plugin and knows none: a plugin's own tools, views and evals live in its `.compound/` folder. Runs on Bun, and shares `skills/setup/tools/config.ts` and `redact.ts` |
| `plugins/atlas-agents` | `agents`: reviews and tasks on Codex, Claude Code, Grok and agy. Its runtime also runs eval trials and judge votes for atlas-compound. The entry point is `skills/agents/tools/agents.mjs`, and `commands/` holds one slash command per CLI command; tests: `bun test` in that folder |
| `scripts/` | Repo checks. Nothing here ships in a plugin |

## Rules for skills

- A plugin is installed alone. A file in one plugin never hard-codes or works out a path into another plugin: installed copies are separate folders. Name the other skill and say what to do when it is missing ("if `atlas-media:images` is available, load it; otherwise write an image brief"). Two things may cross. First, a folder that the other skill reports about itself at run time can be passed on, which is how the content reviewer is handed the humanizer's reference folder. Second, the atlas-compound eval harness imports the atlas-agents runtime from its installed plugin, or from the same checkout in development. It stops with an installation message when the runtime is missing or incompatible.
- Inside a plugin, a skill may point at a sibling skill with `../<skill>/`. Every relative path in a skill is relative to that skill's folder. A file that moves to another skill takes its pointers with it: fix them.
- The Brain and Project rules live once, in `plugins/atlas-core/skills/second-brain/SKILL.md`. Every other `SKILL.md` has a `**Brain level: ...**` line. A skill that reads or saves notes (`lookup` or `project`) also carries the pointer block, identical in every copy (the reference copy is in `driver`): it loads `second-brain` first, and without it follows the conventions of the repository it works in. A skill that never touches notes, like a writing skill, is level `none` and carries no pointer and no rules. Never copy the rules into another skill. A new skill also gets a line in the `EXPECTED` list of `scripts/check-brain-contract.sh`.
- JavaScript runs with Bun (`bun install`, `bun run`, `bunx`), Python with uv (`uv run`). Never npm, npx, yarn, pnpm, pip or a bare `python3`. `scripts/check-style.sh` checks it.
- The config file is read one key at a time, never whole. There is no active project: a task works out its project from the request, the folder and the files.
- Frontmatter is `name` and `description` only, and the folder name equals `name`. Skill names are unique across the seven plugins.
- An agent exists only when a workflow step calls it by name. No `tools:` list: agents inherit every tool, and read-only ones set `disallowedTools: [Write, Edit, NotebookEdit]`. The agent file sits in its skill's `agents/` folder and is listed in the plugin's `plugin.json`.
- A command that needs a skill's own folder is written in its `SKILL.md` with `${CLAUDE_SKILL_DIR}`. Other files of the skill write `{SKILL_DIR}` and say in their first line whose folder that is. A skill hands over to such a file of a sibling skill by naming the skill ("load the `images` skill"), never by its path.

## Writing style

Every file under `plugins/` reads the same way. `scripts/check-style.sh` enforces the mechanical rules; fenced code, quoted examples (`>` lines) and the headings of `templates/` files are exempt. In `reference/locales/` files, text in quotes skips the spelling and all-caps checks.

- Address the reader as "you", in the imperative ("Read the file", "Ask the user"). Never "the agent should" or "Atlas will".
- Headings in sentence case: capitalize the first word, the word after a step number (`### 2. Read the file`) or a colon, proper nouns and acronyms.
- US spelling (color, behavior, organize).
- No em dashes. Use a colon, a comma or a new sentence.
- Arrows are `→`, never `->`.
- No all-caps emphasis (MUST, NEVER, CRITICAL). Use bold for a hard rule. A gate that waits for the user is written **Stop and wait.** Status values stay in capitals: PASS, NEEDS REVISION, BLOCKED, NOT CHECKED, NOT RUN, and the severities BLOCKER, WARNING and SUGGESTION.
- "To-do", never "todo", except where a tool needs the literal word (the `.todos/` folder, Obsidian's `[!todo]` callout) and in Spanish examples.
- Numbered steps are `### 1. Name` or `1. **Name**`, never `Step 1`. Workflow files live in `workflows/`.
- A description is one shape: what the skill does, starting with a verb; then `Use for` with the phrases that should trigger it; then `Not for` when another skill owns a close request. No `: ` in it, because the frontmatter is unquoted YAML.

## Checks before a PR

```bash
claude plugin validate .
for p in plugins/*/; do claude plugin validate "$p"; done
scripts/check-brain-contract.sh
scripts/check-style.sh
plugins/atlas-writing/skills/humanizer/tools/lint.sh --self-check
plugins/atlas-writing/skills/translator/tools/check.sh --self-check
(cd plugins/atlas-compound && bun test)
(cd plugins/atlas-core/.compound/tools && bun test)
(cd plugins/atlas-core/skills/driver/tools && bun test)
(cd plugins/atlas-agents/skills/agents/tools && bun test)
```

Bump `version` in the `plugin.json` of every plugin you changed: an unchanged version reaches nobody. The version lives only there, never in the catalog.

Update the docs in the same PR as the change, so they match the code: the root `README.md` (the plugin table's versions, skills and agents, and the configuration section), the plugin's own `README.md`, `.env.example` and the config keys table in `second-brain`'s `workflows/setup.md` for a config key, the catalog descriptions in `marketplace.json`, and the layout table above. Read each one against your change, and fix any line it makes wrong.

## Working on this repo

This repo is public. It holds the plugins, which carry method only, and anyone can read them, install them and open PRs.

Nothing personal goes in it. Logs, eval runs and results, the private data atlas-compound keeps in the state folder, feedback entries, project context and anything quoted from the brain or a real session live in the brain, agent memory or local state. If a file would expose any of that, it stays out of every commit.

Never commit or push to `main`. Work on a branch and open a PR: `main` only changes through a merged PR, and a GitHub ruleset enforces it.

Never merge a PR unless the user asks for it explicitly. Otherwise, agents open the PR and stop there.
