# Bring another machine's files over

`{SKILL_DIR}` is the `analytics` skill's folder. **Copy only when the user asks**: it moves their data between two of their own machines, over their own `ssh`.

```bash
bun --no-env-file --config=/dev/null "{SKILL_DIR}/tools/query.ts"   # {QUERY}
bun --no-env-file --config=/dev/null "{SKILL_DIR}/tools/pull.ts"    # {PULL}
```

Every path and record carries its machine's tag, so a copy overwrites nothing and the next query sees both machines.

## What to copy

Each folder holds one folder per machine tag: copy the other machine's into the same place here. `{QUERY} --paths` on each machine prints the real paths.

| What | Folder |
| --- | --- |
| The session log | `<data dir>/logs/<tag>/` |
| A plugin's eval runs | `<checkout>/.compound/.local/<plugin>/evals/<tag>/` |
| Eval runs of a plugin with no configured source | `<data dir>/evals/<plugin>/<tag>/` |
| Feedback entries | `<checkout>/.compound/.local/<plugin>/feedback/<tag>/` and `<checkout>/.compound/.local/_repo/feedback/<tag>/` |

`<checkout>` is the plugin's main checkout on that machine, or a folder of the state folder. Copy into the folder `--paths` lists first, and only there, or that machine shows twice.

## The pull tool

```bash
{PULL} --dry-run server:.local/state/atlas/compound/logs/server ~/.local/state/atlas/compound/logs
{PULL} server:Code/tool-shed/.compound/.local/demo-plugin/evals/server ~/Code/tool-shed/.compound/.local/demo-plugin/evals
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
{QUERY} "SELECT machine, count(*) AS sessions, min(started) AS first, max(ended) AS last FROM sessions GROUP BY ALL ORDER BY machine"
```
