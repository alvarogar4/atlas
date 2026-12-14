# QMD reference

How to check for [QMD](https://github.com/tobi/qmd), query it and keep its index fresh. QMD ranks notes by keywords and, when embeddings are set up, by meaning. `{QMD}` is the `ATLAS_QMD_CMD` value that rule 2 of **Brain** in SKILL.md reads, the absolute path of one executable. Not set means not available, even with a `qmd` on the PATH: naming it is the user's consent.

## Check

Once per session:

1. `cd "{BRAIN_PATH}" && {QMD} status` exits 0. Run every QMD command from the brain folder, so a `.qmd` index in the project you happen to be in is not used instead.
2. At least one collection has its folder inside `{BRAIN_PATH}` (`{QMD} collection show <name>` prints `Path:`). If none does, use grep.
3. Note whether any vectors are embedded.

## What Atlas never does on its own

Install QMD, or run `{QMD} embed` or `{QMD} pull`: they may download models or send note text to an embedding service, so vectors are the user's setup, and QMD's "Run 'qmd embed'" hints are for the user. Nor run `{QMD} update` without `ATLAS_QMD_REFRESH=1`.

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

- Write the lines yourself. Each `lex:` line is a set of words that must all appear; several lines are alternatives. The `vec:` line is the question as you would ask a person, in any language: a Spanish question finds English notes. It goes next to the keyword lines, never instead of them, and only when vectors are embedded.
- Don't use the automatic modes unless the user asks (`{QMD} query "question"` without lines, `vsearch`): they find fewer notes and need QMD's models on the machine. Pass `--no-rerank`.
- Stay inside the brain: if some collections live outside `{BRAIN_PATH}`, pass `-c <name>` for each one inside it, on every search.
- Stay inside the scope: when the request is about one project's or one client's folder, keep only the results under it, or grep that folder instead. A request about a client with no folder named ("everything about Acme") is brain-wide.
- Results are `#docid,score,qmd://<collection>/<path>`: the file is the collection's `Path:` plus `<path>`, or print it with `{QMD} get "qmd://<collection>/<path>"`. Options go after the command, and `{QMD}` is quoted if its path has spaces.

## Freshness

QMD answers from its index, which can be behind the files. With `ATLAS_QMD_REFRESH=1`, run `{QMD} update` once, before the first search of a session; the plugin's hook also runs it after an agent writes a note (in Claude Code, and in Codex when `atlas-core` is installed as a Codex plugin and its hook is trusted). Either way, use grep for a note written a moment ago: it may not be in the index yet.
