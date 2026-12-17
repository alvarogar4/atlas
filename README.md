# Atlas

Atlas is seven focused plugins for Claude Code that also load as standard [Agent Skills](https://agentskills.io) in Codex, Cursor, Gemini CLI, GitHub Copilot, OpenCode and other agents. Each one works on its own, with or without a knowledge base (a "brain").

## The plugins

| Plugin | Version | Skills | Agents | Works best with |
| --- | --- | --- | --- | --- |
| `atlas-core` | 4.2.0 | `second-brain` (capture, recall, PARA, projects, competitors), `driver` (day plan, with a check of the notes against their sources; daily, weekly, monthly reviews), `strategy` (frameworks, decisions, OKRs) | `researcher`, `critic`, `digest`, `gather`, `reconciler` | `atlas-marketing`, `atlas-customers` |
| `atlas-writing` | 4.0.9 | `humanizer` (43 patterns and a linter), `translator` (22 patterns, locale files) | | |
| `atlas-marketing` | 4.0.12 | `brand`, `editorial`, `content`, `content-review` | `content_reviewer` | Requires `atlas-writing`. `atlas-core`, `atlas-media` |
| `atlas-media` | 4.0.8 | `images`, `diagrams`, `video` | | `atlas-marketing` |
| `atlas-customers` | 2.0.7 | `calls`, `customer-success`, `sales` | | `atlas-writing`, `atlas-core` |
| `atlas-compound` | 1.2.0 | `feedback`, `improve`, `status`, `setup` (the feedback loop: an issue plus private context, then a pull request), `evals` (compare versions of any plugin across agents), `analytics` (an opt-in session and tool-call log, queried with DuckDB), `memory-review` (old memories and instruction files) | | Requires `atlas-agents` for evals. Any plugin, from Atlas or not |
| `atlas-agents` | 1.1.5 | `agents` (reviews and tasks on Codex, Claude Code, Grok and agy) | | |

## Install

### Claude Code

```bash
/plugin marketplace add alvarogar4/atlas
/plugin install atlas-core@atlas-marketplace
/plugin install atlas-writing@atlas-marketplace
/plugin install atlas-marketing@atlas-marketplace    # also installs atlas-writing
/plugin install atlas-media@atlas-marketplace
/plugin install atlas-customers@atlas-marketplace
/plugin install atlas-compound@atlas-marketplace   # also installs atlas-agents
/plugin install atlas-agents@atlas-marketplace
```

Evals require `atlas-agents`. Claude Code installs it with `atlas-compound`. In other agents, install it yourself.

Install only the ones you want. To set up a knowledge base: `/atlas-core:second-brain setup`. To set up the improvement loop: `/atlas-compound:setup`.

### Any other agent

Run these in an ordinary terminal, not from inside an agent. They need [Bun](https://bun.sh). The skills CLI replaces a skill of the same name without asking, so list both sides first:

```bash
bunx skills add alvarogar4/atlas --list    # the 23 Atlas skills
bunx skills list                           # what you have (add -g for your home folder)
```

Then install all 23, naming your agent after `-a` (`codex`, `cursor`, `gemini-cli`, `github-copilot`, `opencode` and others; `-g` installs for every project):

```bash
bunx skills add alvarogar4/atlas --skill '*' -a codex
```

From Codex CLI 0.177, Codex shows the model each skill's name but not its description, so a skill seldom loads unless you name it. To show the descriptions again, add the key to `~/.codex/config.toml`, under its `[features]` table if it already has one:

```toml
[features]
omit_skill_descriptions = false
```

To install less, take whole sets, since the skills of one set read each other's files, and pass each name with its own `--skill`:

| Set | Skills |
| --- | --- |
| Core | `second-brain`, `driver`, `strategy` |
| Writing | `humanizer`, `translator` (each also works alone) |
| Marketing | `brand`, `editorial`, `content`, `content-review`, plus `humanizer` and `translator` |
| Media | `images`, `diagrams`, `video` |
| Customers | `calls`, `customer-success`, `sales` |
| Compound | `setup`, `feedback`, `improve`, `status`, `evals`, `analytics`, `memory-review` (the names are short: check that you have no `setup` or `status` skill of your own first) |
| Agents | `agents` |

## With or without a brain

The brain is a folder of notes in the PARA layout (`inbox/`, `projects/`, `areas/`, `resources/`, `archives/`), and it is optional. With one, every skill that reads or saves notes first loads `atlas-core:second-brain`, which holds the brain rules once: the marketing and media skills then load the project, and the customer skills look the account up. The writing skills leave the brain alone. Without a brain, or without `atlas-core` installed, each skill works in the current folder and follows the conventions of the repository you are in. The path is one line in `~/.config/atlas/.env`, `ATLAS_BRAIN_PATH=~/brain`, and every agent on the machine reads the same file. There is no "active project" any more: each task works out its project from your request, the folder you work in and the files it touches.

When the brain, or a project folder inside it, is a git repository with a remote, the day plan also checks its notes against the systems that own their facts (a tracker, a CRM, a code host, whatever your tools reach). It proposes the fixes as one pull request per repository, on a branch named `atlas/reconcile-<date>`: it never pushes to the default branch and never merges, and while a pull request is open it does nothing more in that repository. A repository other people can read gets a draft, and never your own notes, mail or messages as a source. The check needs `git` and the GitHub CLI (`gh`).

## Notes

- **Not an Anthropic product.** Atlas is independent. Every plugin name starts with `atlas-` so it cannot be confused with Anthropic's own `marketing`, `sales`, `brand-voice` or `design` plugins, or with any other marketplace. If you have both, call an Atlas skill by its full name, for example `/atlas-marketing:content`.

## Configuration

Atlas reads its settings from `~/.config/atlas/.env`, one `KEY=value` per line. Set `ATLAS_CONFIG` to an absolute path to keep the file somewhere else. [`.env.example`](.env.example) has the keys with their comments:

| Key | What it sets |
| --- | --- |
| `ATLAS_BRAIN_PATH` | The brain folder |
| `ATLAS_PATH_<NAME>` | A folder to treat as a project: work from it and Atlas uses that project. It is also the project's root when the brain has no `projects/<name>/` folder. `<NAME>` is the project name in upper case, with `-` written as `_` |
| `ATLAS_QMD_CMD` | The absolute path of the [QMD](https://github.com/tobi/qmd) executable. Atlas uses QMD only when this is set |
| `ATLAS_QMD_REFRESH` | `1` lets Atlas refresh QMD's index with `qmd update` |
| `ATLAS_OBSIDIAN_CMD` | The Obsidian CLI, for links, tags and search through the running app. Unset, Atlas looks for `obsidian` on the `PATH` |
| `ATLAS_COMPOUND_REPO` | A checkout of a plugin source repository, for `atlas-compound`. Repeat the line for each one. Feedback, improvements and eval results for a plugin go to the checkout whose catalog lists it |
| `ATLAS_MACHINE` | The tag of this machine in every record and path `atlas-compound` writes. Default: a random tag kept in the state folder's `machine-id` |
| `ATLAS_COMPOUND_LOG` | `1` turns the session and tool-call log on |
| `ATLAS_COMPOUND_DATA` | Where `atlas-compound` keeps the session log and other data that belongs to no single plugin |
| `ATLAS_COMPOUND_CASES` | A folder of private eval case files |
| `ATLAS_COMPOUND_SCRUB` | A private file of words that must never reach an issue or a pull request |

A skill uses an exported variable of the same name before the file, and the hooks (the QMD refresh, the `atlas-compound` log) read the file only. When a key is on several lines, the last one wins, and an empty one turns it off (`ATLAS_QMD_CMD=` with nothing after it means no QMD). `ATLAS_PATH_<NAME>` and `ATLAS_COMPOUND_REPO` are the exceptions: every line counts, one per folder.

When `ATLAS_BRAIN_PATH` points at a folder that does not exist, or the brain path has to come from a config file that is there and cannot be read, the skills stop and say so; they do not fall back to the current folder. When the brain path comes from the conversation or an exported variable, an unreadable file only turns QMD and the Obsidian CLI off, and the skills search with grep.

With `ATLAS_QMD_REFRESH=1`, `second-brain` refreshes QMD's index before the first search of a session, and in Claude Code, and in Codex once you trust the hook in `/hooks`, `atlas-core` also refreshes it after an agent writes a note (that hook needs [uv](https://docs.astral.sh/uv/)). A note written a moment ago is still found with grep.

`atlas-compound` writes to GitHub only when you run its `feedback` or `improve` skill (an issue; a branch and a pull request), and has no telemetry or upload; [its README](plugins/atlas-compound/README.md#what-leaves-your-computer) lists everything that leaves your computer. Its session and tool-call log is off until `ATLAS_COMPOUND_LOG=1` and stays on your disk; [its README](plugins/atlas-compound/README.md) says what is recorded and what never is. The `analytics` skill needs [DuckDB](https://duckdb.org).

## Repo layout

Each plugin is a folder under `plugins/`.

```
.
├── .claude-plugin/marketplace.json     # the catalog: seven plugins
├── plugins/
│   └── <name>/
│       ├── .claude-plugin/plugin.json  # the manifest: name, version, agents
│       └── skills/<skill>/SKILL.md     # one folder per skill
└── scripts/                            # repo checks, not shipped in a plugin
```

## License

License and commercial terms: https://github.com/alvarogar4/atlas/blob/main/LICENSE.md
