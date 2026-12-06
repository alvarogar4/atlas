# Bring another machine's files over

`{SKILL_DIR}` is the `analytics` skill's folder. Use this when the user works on more than one computer and wants one answer across them.

Every machine has a tag (`ATLAS_MACHINE` in the Atlas config, or a random one kept in the state folder's `machine-id`), and the tag is in every path and in every record. So one machine's files never have the name of another's, and bringing them together is a plain copy: nothing is overwritten, nothing has to be loaded, and the next query sees both machines.

**Copy only when the user asks.** The copy moves the user's data between two of their own machines, over their own `ssh`. Nothing else in this plugin moves data anywhere.

## What to copy

Each of these folders holds one folder per machine. Copy the other machine's folder into the same place here. In the examples the other machine's tag is `server`, it is reached as `server` over `ssh`, and this machine's tag is `laptop`.

| What | Folder on each machine |
| --- | --- |
| The session log | `<data dir>/logs/<tag>/` |
| A plugin's eval runs | `<checkout>/.compound/.local/<plugin>/evals/<tag>/` |
| Eval runs of a plugin with no configured source | `<data dir>/evals/<plugin>/<tag>/` |
| Feedback entries | `<checkout>/.compound/.local/<plugin>/feedback/<tag>/`, and `<checkout>/.compound/.local/_repo/feedback/<tag>/` |

`<checkout>` is the plugin's main checkout on that machine. For a repository that is one plugin, or a checkout the config does not name, `<checkout>/.compound/.local/` is `${XDG_STATE_HOME:-~/.local/state}/atlas/compound/repos/<folder name>-<8 hex digits>/` instead. When the two machines keep the checkout in different places, copy into the folder this machine uses. What a checkout saved before the config named it (or before it became one plugin) stays in the other of those two places, and analytics reads both: `--paths` lists the folder in use first. Copy into that one: a machine copied into both shows twice.

To get the real paths, run this on each machine. It prints the data folder, the log's machines and every folder of eval runs and feedback:

```bash
"{SKILL_DIR}/tools/query.sh" --paths
```

## The pull tool

```bash
"{SKILL_DIR}/tools/pull.sh" --dry-run server:.local/state/atlas/compound/logs/server ~/.local/state/atlas/compound/logs
"{SKILL_DIR}/tools/pull.sh" server:.local/state/atlas/compound/logs/server ~/.local/state/atlas/compound/logs
"{SKILL_DIR}/tools/pull.sh" server:Code/tool-shed/.compound/.local/demo-plugin/evals/server ~/Code/tool-shed/.compound/.local/demo-plugin/evals
```

The first argument is the other machine's folder, the one named after its tag: `host:path` copies over `ssh`, a plain path copies from this computer. The second is the folder on this machine that holds one folder per machine, one of the folders `--paths` lists. The tool runs `rsync -a --update --no-links --no-devices --no-specials` from the first into `<second>/<tag>/`, by the real path of that folder, and prints the files that arrived. Only regular files and folders are copied: a link, a device or a named pipe on the other side stays there. `--dry-run` shows what would arrive and copies nothing. Run it again later: only what is new or has grown is copied, and a file that is newer here than on the other side is kept.

It refuses:

- any `rsync` option, so there is never a `--delete`;
- a source in `rsync`'s daemon syntax (`host::path`, `rsync://`);
- a source whose last folder is this machine's own tag, or is not a tag at all. This machine's tag is the one in the Atlas config file (or the random one in the state folder's `machine-id`), as the log hook reads it; with no tag in the config, the tag that earlier versions made from the host name counts as this machine's too;
- a shell that exports an `ATLAS_MACHINE` other than the config file's: the feedback and eval tools run from that shell write this machine's records under the exported tag. Unset it, or set the same tag in the config file;
- a local source with a link anywhere in its path: give its real path;
- a local folder that analytics does not read, that is itself one machine's folder, or that is reached through a link below the data folder, a checkout's root (a `.compound/.local` that is a link to a shared folder too) or the state folder;
- a tag folder here that is a link, or that is not yours;
- inside a git checkout (a checkout's `.compound/.local/`, or a data or state folder placed in one), a tag folder that git does not ignore or that holds a file git tracks (also one deleted from the disk, which the copy would bring back);
- two sides that are not the same kind of folder (a source under `logs/` into a local `evals/`).

## The same by hand

One `rsync` per folder, regular files only, with no `--delete`, and the tag at the end of both sides:

```bash
rsync -a --update --no-links --no-devices --no-specials server:.local/state/atlas/compound/logs/server/ ~/.local/state/atlas/compound/logs/server/
rsync -a --update --no-links --no-devices --no-specials server:Code/tool-shed/.compound/.local/demo-plugin/evals/server/ ~/Code/tool-shed/.compound/.local/demo-plugin/evals/server/
```

## Rules

- **No two machines with the same tag.** If `--paths` shows the same tag on both, set a different `ATLAS_MACHINE` on one of them (`/atlas-compound:setup`) before anything is copied. Records written before the change keep the old tag.
- **Never `--delete`, and never into this machine's own folder.** A machine's folder is written by that machine only. The copy of another machine's folder here is for reading: do not edit it: the next pull replaces a file that changed on the other side, unless the copy here is newer.
- **Copy from the machine that wrote the files.** To bring this machine's files to the other one, run the pull there, with this machine's tag.

## Check it

```bash
"{SKILL_DIR}/tools/query.sh" "SELECT machine, count(*) AS sessions, min(started) AS first, max(ended) AS last FROM sessions GROUP BY ALL ORDER BY machine"
```
