# Atlas marketplace

This repo is a Claude Code plugin marketplace with five plugins. It holds method only. The plugins also load as standard Agent Skills in other agents.

## Layout

| Path | What |
| --- | --- |
| `.claude-plugin/marketplace.json` | The catalog: five entries, each `./plugins/<name>` |
| `plugins/atlas-core` | `second-brain`, `driver`, `strategy`; agents `researcher`, `critic`, `digest`; the QMD refresh hook |
| `plugins/atlas-writing` | `humanizer`, `translator` |
| `plugins/atlas-marketing` | `brand`, `editorial`, `content`, `content-review`; agent `content_reviewer`. Depends on `atlas-writing` |
| `plugins/atlas-media` | `images`, `diagrams`, `video` |
| `plugins/atlas-customers` | `calls`, `customer-success`, `sales` |
| `scripts/` | Repo checks. Nothing here ships in a plugin |

## Rules for skills

- A plugin is installed alone. A file in one plugin never hard-codes or works out a path into another plugin: installed copies are separate folders. Name the other skill and say what to do when it is missing ("if `atlas-media:images` is available, load it; otherwise write an image brief"). One thing may cross: a folder that the other skill reports about itself at run time can be passed on, which is how the content reviewer is handed the humanizer's reference folder.
- Inside a plugin, a skill may point at a sibling skill with `../<skill>/`. Every relative path in a skill is relative to that skill's folder. A file that moves to another skill takes its pointers with it: fix them.
- The Brain and Project rules live once, in `plugins/atlas-core/skills/second-brain/SKILL.md`. Every other `SKILL.md` has a `**Brain level: ...**` line. A skill that reads or saves notes (`lookup` or `project`) also carries the pointer block, identical in every copy (the reference copy is in `driver`): it loads `second-brain` first, and without it follows the conventions of the repository it works in. A skill that never touches notes, like a writing skill, is level `none` and carries no pointer and no rules. Never copy the rules into another skill. A new skill also gets a line in the `EXPECTED` list of `scripts/check-brain-contract.sh`.
- The config file is read one key at a time, never whole. There is no active project: a task works out its project from the request, the folder and the files.
- Frontmatter is `name` and `description` only, and the folder name equals `name`. Skill names are unique across the five plugins.
- An agent exists only when a workflow step calls it by name. No `tools:` list: agents inherit every tool, and read-only ones set `disallowedTools: [Write, Edit, NotebookEdit]`. The agent file sits in its skill's `agents/` folder and is listed in the plugin's `plugin.json`.
- A command that needs a skill's own folder is written in its `SKILL.md` with `${CLAUDE_SKILL_DIR}`. Other files of the skill write `{SKILL_DIR}` and say in their first line whose folder that is. A skill hands over to such a file of a sibling skill by naming the skill ("load the `images` skill"), never by its path.

## Checks before a PR

```bash
claude plugin validate .
for p in plugins/*/; do claude plugin validate "$p"; done
scripts/check-brain-contract.sh
plugins/atlas-writing/skills/humanizer/tools/lint.sh --self-check
```

Bump `version` in the `plugin.json` of every plugin you changed: an unchanged version reaches nobody. The version lives only there, never in the catalog.

## Working on This Repo

This repo is public. It holds the plugins, which carry method only, and anyone can read them, install them and open PRs.

Nothing personal goes in it. Logs, eval runs and results, `.local/` data, feedback entries, project context and anything quoted from the brain or a real session live in the brain, agent memory or local state. If a file would expose any of that, it stays out of every commit.

Never commit or push to `main`. Work on a branch and open a PR: `main` only changes through a merged PR, and a GitHub ruleset enforces it.

Never merge a PR unless the user asks for it explicitly. Otherwise, agents open the PR and stop there.
