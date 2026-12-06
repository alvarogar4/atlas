# Bring another machine's files over

`{SKILL_DIR}` is the `analytics` skill's folder. **Copy only when the user asks**: it moves their data between two of their own machines, over their own `ssh`.

Every machine's tag (`ATLAS_MACHINE` in the Atlas config, or a random one in the state folder's `machine-id`) is in every path and record, so a copy overwrites nothing and the next query sees both machines.

## What to copy

Each folder holds one folder per machine tag: copy the other machine's into the same place here. `"{SKILL_DIR}/tools/query.sh" --paths` on each machine prints the real paths.

| What | Folder |
| --- | --- |
| The session log | `<data dir>/logs/<tag>/` |
| A plugin's eval runs | `<checkout>/.compound/.local/<plugin>/evals/<tag>/` |
| Eval runs of a plugin with no configured source | `<data dir>/evals/<plugin>/<tag>/` |
| Feedback entries | `<checkout>/.compound/.local/<plugin>/feedback/<tag>/` and `<checkout>/.compound/.local/_repo/feedback/<tag>/` |

`<checkout>` is the plugin's main checkout on that machine. For a repository that is one plugin, or a checkout the config does not name, `<checkout>/.compound/.local/` is `${XDG_STATE_HOME:-~/.local/state}/atlas/compound/repos/<folder name>-<8 hex digits>/`. Analytics reads both places: copy into the one `--paths` lists first, and only there, or that machine shows twice.

## The pull tool

```bash
"{SKILL_DIR}/tools/pull.sh" --dry-run server:.local/state/atlas/compound/logs/server ~/.local/state/atlas/compound/logs
"{SKILL_DIR}/tools/pull.sh" server:Code/tool-shed/.compound/.local/demo-plugin/evals/server ~/Code/tool-shed/.compound/.local/demo-plugin/evals
```

Here the other machine is `server` over `ssh`, and its tag too. The first argument is its tag folder (`host:path`, or a local path), the second the folder here that `--paths` lists. The tool runs `rsync -a --update --no-links --no-devices --no-specials` into `<second>/<tag>/` and prints what arrived: only what is new or has grown, keeping a file that is newer here. `--dry-run` copies nothing. It refuses any `rsync` option, a source whose last folder is this machine's tag or no tag, a local folder analytics does not read or that is one machine's folder, and two sides of different kinds (`logs/` into `evals/`).

By hand: one `rsync` per folder, regular files only, no `--delete`, the tag at the end of both sides.

```bash
rsync -a --update --no-links --no-devices --no-specials server:.local/state/atlas/compound/logs/server/ ~/.local/state/atlas/compound/logs/server/
```

## Rules

- **One tag per machine.** When `--paths` shows the same tag on both, set another `ATLAS_MACHINE` on one of them (`/atlas-compound:setup`) before copying. Older records keep the old tag.
- **Never `--delete`, and never into this machine's own folder.** A machine's folder is written by that machine only. Do not edit the copy here.
- **Pull from the machine that wrote the files.** To send this machine's files to the other, run the pull there.

Check:

```bash
"{SKILL_DIR}/tools/query.sh" "SELECT machine, count(*) AS sessions, min(started) AS first, max(ended) AS last FROM sessions GROUP BY ALL ORDER BY machine"
```
