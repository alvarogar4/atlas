# Bring another machine's files over

`{SKILL_DIR}` is the `analytics` skill's folder. Copy only when the user asks (SKILL.md, "Nothing leaves this computer").

```bash
bun --no-env-file --config=/dev/null "{SKILL_DIR}/tools/query.ts"   # {QUERY}
bun --no-env-file --config=/dev/null "{SKILL_DIR}/tools/pull.ts"    # {PULL}
```

Every folder below holds one folder per machine tag, so a copy overwrites nothing and the next query sees both machines. Copy the other machine's tag folder into the same place here: the folder `{QUERY} --paths` lists first, and only there, or that machine shows twice.

| What | Folder |
| --- | --- |
| The session log | `<data dir>/logs/<tag>/` |
| A plugin's eval runs | `<checkout>/.compound/.local/<plugin>/evals/<tag>/` |
| Eval runs of a plugin with no configured source | `<data dir>/evals/<plugin>/<tag>/` |
| Feedback entries | `<checkout>/.compound/.local/<plugin>/feedback/<tag>/` and `<checkout>/.compound/.local/_repo/feedback/<tag>/` |

`<checkout>` is the plugin's main checkout on that machine, or a folder of the state folder.

## The pull tool

```bash
{PULL} --dry-run server:.local/state/atlas/compound/logs/server ~/.local/state/atlas/compound/logs
```

The first argument is the other machine's tag folder (`host:path`, or a local path), the second the folder here that `--paths` lists. It copies with `rsync` into `<second>/<tag>/` only what is new or has grown, keeps a file that is newer here, and prints what arrived. `--dry-run` copies nothing. It refuses what would copy into the wrong place (this machine's own tag, two sides of different kinds). By hand: one `rsync` per folder, regular files only, no `--delete`, the tag folder with a trailing `/` on both sides:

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
