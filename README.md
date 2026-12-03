# Atlas

Atlas is five focused plugins for Claude Code that also load as standard [Agent Skills](https://agentskills.io) in Codex, Cursor, Gemini CLI, GitHub Copilot, OpenCode and other agents. Each one works on its own, with or without a knowledge base (a "brain").

## The plugins

| Plugin | Version | Skills | Agents | Works best with |
| --- | --- | --- | --- | --- |
| `atlas-core` | 4.0.0 | `second-brain` (capture, recall, PARA, projects, competitors), `driver` (day plan; daily, weekly, monthly reviews), `strategy` (frameworks, decisions, OKRs) | `researcher`, `critic`, `digest` | `atlas-marketing`, `atlas-customers` |
| `atlas-writing` | 4.0.0 | `humanizer` (43 patterns and a linter), `translator` (18 patterns) | | |
| `atlas-marketing` | 4.0.0 | `brand`, `editorial`, `content`, `content-review` | `content_reviewer` | Requires `atlas-writing`. `atlas-core`, `atlas-media` |
| `atlas-media` | 4.0.0 | `images`, `diagrams`, `video` | | `atlas-marketing` |
| `atlas-customers` | 2.0.0 | `calls`, `customer-success`, `sales` | | `atlas-writing`, `atlas-core` |

## Install

### Claude Code

```bash
/plugin marketplace add alvarogar4/atlas
/plugin install atlas-core@atlas-marketplace
/plugin install atlas-writing@atlas-marketplace
/plugin install atlas-marketing@atlas-marketplace    # also installs atlas-writing
/plugin install atlas-media@atlas-marketplace
/plugin install atlas-customers@atlas-marketplace
```

Install only the ones you want. To set up a knowledge base: `/atlas-core:second-brain setup`.

### Any other agent

Run these commands yourself, in an ordinary terminal. The skills CLI asks nothing when an agent runs it (it detects Codex, Claude Code, Cursor and others) or when you pass `--all` or `-y`, and then it replaces a skill of the same name without warning. If it says an agent was detected, use another terminal.

Check the names first. The first line lists the 15 Atlas skills without installing anything, the second the skills already installed in this project (add `-g` for your home folder):

```bash
npx skills add alvarogar4/atlas --list
npx skills list
```

Compare the two lists at the scope you will install to, and also look in the folders themselves (`ls .agents/skills`, or `ls ~/.agents/skills` and your agent's own skills folder for your home folder): `npx skills list` leaves out a folder that has no `SKILL.md`, and the install replaces it all the same. In a project, Codex, Cursor, Gemini CLI, GitHub Copilot and OpenCode all read one folder, `.agents/skills/`, so an Atlas `sales` or `content` there replaces your own skill of that name for all of them. Leave out the sets whose names you want to keep. Then install:

```bash
npx skills add alvarogar4/atlas --skill '*' -a codex
```

This installs all 15 skills, and it is the supported route. Name your agent after `-a` (`codex`, `cursor`, `gemini-cli`, `github-copilot`, `opencode` and others). The CLI asks whether the skills go in the current project or in your home folder for every project (`-g` picks the second), lists the skill folders it will create and asks you to confirm. It marks a folder as an overwrite only when it finds that skill in the agent's own folder, which can differ from the folder it writes to, so rely on the check above. `--all` is short for `--skill '*' --agent '*' -y`: it installs for every agent the CLI supports and asks nothing.

The skills of one plugin read each other's files, so a skill installed on its own is missing some of them. To install less, take a whole set and pass each name with its own `--skill`:

| Set | Skills |
| --- | --- |
| Core | `second-brain`, `driver`, `strategy` |
| Writing | `humanizer`, `translator` (each also works alone) |
| Marketing | `brand`, `editorial`, `content`, `content-review`, plus `humanizer` and `translator` |
| Media | `images`, `diagrams`, `video` |
| Customers | `calls`, `customer-success`, `sales` |

```bash
npx skills add alvarogar4/atlas --skill humanizer --skill translator -a codex
```

Other agents do not install dependencies for you: the marketing set needs `humanizer` and `translator`.

## With or without a brain

The brain is a folder of notes in the PARA layout (`inbox/`, `projects/`, `areas/`, `resources/`, `archives/`), and it is optional. With one, every skill that reads or saves notes first loads `atlas-core:second-brain`, which holds the brain rules once: the marketing and media skills then load the project, and the customer skills look the account up. The writing skills leave the brain alone. Without a brain, or without `atlas-core` installed, each skill works in the current folder and follows the conventions of the repository you are in. The path is one line in `~/.config/atlas/.env`, `ATLAS_BRAIN_PATH=~/brain`, and every agent on the machine reads the same file. There is no "active project" any more: each task works out its project from your request, the folder you work in and the files it touches.

## Upgrading from 3.x

4.0 splits the single `atlas` plugin into five, and the catalog renames `atlas` to `atlas-core`. When Claude Code updates the marketplace, it rewrites `atlas@atlas-marketplace` to `atlas-core@atlas-marketplace` in your settings and shows `Renamed to "atlas-core"` once. It does not download the new plugin: Atlas stays off until you install `atlas-core`, and the rename does not add the other four plugins. Codex has no rename: see the table below.

Move your settings first. 3.x also read a `.env` file at the root of the installed plugin folder or of an Atlas checkout. 4.0 reads only `${ATLAS_CONFIG:-~/.config/atlas/.env}` and exported variables, and with no brain path it works in the current folder. If your keys are in the old file, copy `ATLAS_BRAIN_PATH` and the others you use (all but `ATLAS_ACTIVE_PROJECT`) into the new one. Then, in the shell you start your agent from, check the brain path 4.0 will use. This is the lookup the skills run: an exported `ATLAS_BRAIN_PATH` first, then the last line of the file that sets it (comment lines do not count), with `~/` expanded. It runs in a child `sh`, so like your agent it sees only exported variables:

```bash
sh <<'EOF'
cfg="${ATLAS_CONFIG:-$HOME/.config/atlas/.env}"
if [ -n "${ATLAS_BRAIN_PATH:-}" ]; then p="$ATLAS_BRAIN_PATH"
elif { [ -e "$cfg" ] || [ -L "$cfg" ]; } && { [ -d "$cfg" ] || [ ! -r "$cfg" ]; }; then echo "cannot read $cfg"; exit 1
else p="$(sed -nE 's/^[[:space:]]*(export[[:space:]]+)?ATLAS_BRAIN_PATH[[:space:]]*=[[:space:]]*//p' "$cfg" 2>/dev/null | tail -n 1)"; fi
p="$(printf '%s' "$p" | tr -d "\r\"'")"
case "$p" in "~/"*) p="$HOME/${p#"~/"}" ;; esac
if [ -z "$p" ]; then echo "no brain path set: 4.0 will work in the current folder"
elif [ -d "$p" ]; then echo "brain: $p"
else echo "not an existing folder: $p"; fi
EOF
```

Update the marketplace only once it prints `brain:` and the folder you expect (or, if you had no brain in 3.x, that no path is set).

Then install the 4.0 plugins, once for each scope where 3.x was installed and in no other: `user` for all your projects, `project` where a repository enables Atlas for its team in `.claude/settings.json`, `local` where you enabled it for yourself in that repository's `.claude/settings.local.json`. Run the project and local lines from inside that repository.

```bash
claude plugin marketplace update atlas-marketplace                # renames atlas to atlas-core in your settings
claude plugin install atlas-core@atlas-marketplace --scope user    # replaces the 3.x copy
claude plugin install atlas-writing@atlas-marketplace --scope user # and each other plugin you use
```

For the other scopes, write `project` or `local` in place of `user`. `marketplace update` takes no `--scope`. Then run `/reload-plugins` or start a new session.

Content review reports written by 3.x do not record which draft they checked, so `atlas-marketing:content` shows those drafts as "changed since review" until they are reviewed again.

| 3.x | 4.0 |
| --- | --- |
| Codex plugin `atlas@atlas-marketplace` | Run `codex plugin marketplace upgrade atlas-marketplace` (or `git pull` in the checkout, if you added the marketplace from a local folder). Then run `codex plugin list --marketplace atlas-marketplace --available --json` and check that `atlas-core` and the other 4.0 plugins you want are listed. If they are not, the marketplace still serves 3.x: update it, or the checkout it points at, before you remove anything. Then `codex plugin remove atlas@atlas-marketplace`, then `codex plugin add <name>@atlas-marketplace` for each plugin you use. Codex does not install dependencies, so add `atlas-writing` with `atlas-marketing` |
| Skills added with `npx skills add` | In an ordinary terminal, as in [Any other agent](#any-other-agent), run `npx skills list` (add `-g` for your home folder). It shows each skill's agents and its source, which comes from the skills lockfile. The CLI groups every folder of one name under one entry, so `npx skills remove` cannot tell an Atlas copy from your own skill of the same name. Remove the 3.x Atlas copies by folder instead: for each of `business-strategy`, `marketing-content` and `marketing-visuals`, open each folder of that name the list points to, and delete it (`rm -r <folder>`) only when its `SKILL.md` is Atlas's (its text calls skills `atlas:<name>`). Leave every other folder of that name. `second-brain`, `humanizer` and `translator` keep their names, so installing their 4.0 sets at the same scope replaces them in place. Remove any of those three that no set you install replaces, the same way: `second-brain` when you skip the core set, for example. Then add the 4.0 sets as in [Any other agent](#any-other-agent) |
| `atlas:second-brain` | `atlas-core:second-brain`. Brand voice, visual identity and audiences moved to `atlas-marketing:brand`; themes, calendars and post ideas to `atlas-marketing:editorial`; the project strategy to `atlas-core:strategy` |
| `atlas:business-strategy` | `atlas-core:strategy` (analysis, decisions, quarterly and annual reviews) and `atlas-core:driver` (the day plan, and the daily, weekly and monthly reviews) |
| `atlas:marketing-content` | `atlas-marketing:content`, `atlas-marketing:content-review`, `atlas-marketing:editorial` |
| `atlas:marketing-visuals` | `atlas-media:images`, `atlas-media:diagrams`, `atlas-media:video` |
| `atlas:humanizer`, `atlas:translator` | `atlas-writing:humanizer`, `atlas-writing:translator` |
| Agent `atlas:market_researcher` | `atlas-core:researcher` |
| Agent `atlas:content_reviewer` | `atlas-marketing:content_reviewer` |
| Agents `atlas:locate_knowledge`, `atlas:analyze_knowledge`, `atlas:strategist` | Retired. Search and recall run in the main conversation; the strategy skill applies frameworks itself |
| `ATLAS_ACTIVE_PROJECT` and "switch project" | Retired. Each task works out its project from your request, the folder you work in and the files it touches. Delete the line from `~/.config/atlas/.env` |
| `.context/preferences.md` | Not created any more. Setup creates `.rules/` |
| New | `atlas-core:driver`, agents `critic` and `digest`, and the `atlas-customers` plugin |

## Notes

- **Not an Anthropic product.** Atlas is independent. Every plugin name starts with `atlas-` so it cannot be confused with Anthropic's own `marketing`, `sales`, `brand-voice` or `design` plugins, or with any other marketplace. If you have both, call an Atlas skill by its full name, for example `/atlas-marketing:content`.
- **`atlas-customers` starts at 2.0.0.** It is new in this marketplace. Its customer success skill was developed separately without a version number, so that standalone skill counts as 1.0.0 and the plugin is the next major version. The other four continue from 3.x, so they start at 4.0.0.

## Configuration

Atlas reads its settings from `~/.config/atlas/.env`, one `KEY=value` per line. Set `ATLAS_CONFIG` to keep the file somewhere else. [`.env.example`](.env.example) has the keys with their comments:

| Key | What it sets |
| --- | --- |
| `ATLAS_BRAIN_PATH` | The brain folder |
| `ATLAS_PATH_<NAME>` | A folder to treat as a project: work from it and Atlas uses that project. It is also the project's root when the brain has no `projects/<name>/` folder. `<NAME>` is the project name in upper case, with `-` written as `_` |
| `ATLAS_QMD_CMD` | The absolute path of the [QMD](https://github.com/tobi/qmd) executable. Atlas uses QMD only when this is set |
| `ATLAS_QMD_REFRESH` | `1` lets Atlas refresh QMD's index with `qmd update` |
| `ATLAS_OBSIDIAN_CMD` | The Obsidian CLI, for links, tags and search through the running app. Unset, Atlas looks for `obsidian` on the `PATH` |

A skill uses an exported variable of the same name (`ATLAS_BRAIN_PATH`, an `ATLAS_PATH_<NAME>` key) before the file, and the QMD refresh hook reads the file only. `ATLAS_PATH_<NAME>` may be on several lines, one per folder you work on a project from.

When `ATLAS_BRAIN_PATH` points at a folder that does not exist, or the config file is there and cannot be read, the skills stop and say so; they do not fall back to the current folder.

The automatic QMD refresh after an agent writes a note runs in Claude Code, after its `Write` and `Edit` tools, and in Codex when `atlas-core` is installed as a Codex plugin, after its `apply_patch` tool, for patches Codex applies on this machine. Codex runs a plugin hook only once you trust it in `/hooks`, and asks again when an update changes the hook's script. Skills installed with `npx skills` and other agents have no hook: there, `second-brain` refreshes the index before the first search of a session.

## Repo layout

Each plugin is a folder under `plugins/`.

```
.
├── .claude-plugin/marketplace.json     # the catalog: five plugins
├── plugins/
│   └── <name>/
│       ├── .claude-plugin/plugin.json  # the manifest: name, version, agents
│       └── skills/<skill>/SKILL.md     # one folder per skill
└── scripts/                            # repo checks, not shipped in a plugin
```

## License

License and commercial terms: https://github.com/alvarogar4/atlas/blob/main/LICENSE.md
