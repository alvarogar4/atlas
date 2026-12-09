# QMD reference

How to check for [QMD](https://github.com/tobi/qmd), query it and keep its index fresh. QMD ranks notes by keywords and, when embeddings are set up, by meaning. It is optional. Which tool fits which request: `reference/search-tools.md`. Below, `{QMD}` is the value of `ATLAS_QMD_CMD`.

## Config

Two optional lines in the Atlas config, each added by `workflows/setup.md` only on the user's yes:

- `ATLAS_QMD_CMD`: the absolute path of one executable, never a command line with arguments or a relative path. Not set means not available, even if a `qmd` is on the PATH: naming it is the user's consent, and whatever that command does when it searches is their setup.
- `ATLAS_QMD_REFRESH=1`: lets Atlas run `{QMD} update` (Freshness below).

## Check

Once per session:

1. `cd "{BRAIN_PATH}" && {QMD} status` exits 0. Run every QMD command from the brain folder, so a `.qmd` index in the project you happen to be in is not used instead.
2. At least one collection has its folder inside `{BRAIN_PATH}` (`{QMD} collection show <name>` prints `Path:`). If none does, use grep.
3. Note whether any vectors are embedded.

## What Atlas never does on its own

- Install QMD.
- Run `{QMD} embed` or `{QMD} pull`: depending on the setup, they download models or send note text to an embedding service. Vectors are the user's setup. QMD's hints ("Run 'qmd embed'...") are meant for the user: ignore them.
- Run `{QMD} update` without `ATLAS_QMD_REFRESH=1`.

## Commands

```bash
cd "{BRAIN_PATH}"

# A question or a topic: 1 to 3 keyword lines (alternatives) and one sentence in plain words
{QMD} query $'lex: Acme pricing proposal\nlex: Acme quote\nvec: the draft pricing proposal for Acme' --no-rerank -n 5 --format files

# A phrase or a name you remember: quotes make an exact phrase
{QMD} search '"single source of truth"' -n 5 --format files

# One collection only; json adds the title, the line and a snippet
{QMD} search 'weekly review' -c brain -n 5 --format json
```

- Write the lines yourself. Each `lex:` line is a set of words that must all appear; several lines are alternatives. The `vec:` line is the question as you would ask a person, in the user's language if you like: a Spanish question finds English notes. It goes next to the keyword lines, never instead of them. With no vectors embedded, leave it out.
- Don't use the automatic modes unless the user asks: `{QMD} query "question"` without lines and `vsearch` found fewer notes than written lines, and they need QMD's models on the machine. Pass `--no-rerank`.
- Stay inside the brain: if some collections live outside `{BRAIN_PATH}`, pass `-c <name>` for each one inside it, on every search.
- Stay inside the scope: when the request is about one project's or one client's folder, keep only the results under it, or grep that folder instead. A request about a client with no folder named ("everything about Acme") is brain-wide.
- Results are `#docid,score,qmd://<collection>/<path>`: the file is the collection's `Path:` plus `<path>`, or print it with `{QMD} get "qmd://<collection>/<path>"`. Options go after the command, and `{QMD}` is quoted if its path has spaces.

## Freshness

QMD answers from its index, which can be behind the files. `{QMD} update` re-reads changed files in every collection and also runs any update command the user attached to a collection, so run it only with `ATLAS_QMD_REFRESH=1`: then once, before the first search of a session. With the flag, the plugin's hook also runs it after an agent writes a note, in Claude Code and in Codex when `atlas-core` is installed as a Codex plugin and its hook is trusted (for patches Codex applies on this machine only). Either way, use grep for a note written a moment ago: it may not be in the index yet.
