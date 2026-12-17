# QMD reference

More on [QMD](https://github.com/tobi/qmd) than the two search commands of SKILL.md → **Finding notes**: what to pass, and how its index stays fresh. QMD ranks notes by keywords and, when embeddings are set up, by meaning. `{QMD}` is the `ATLAS_QMD_CMD` value that rule 2 of **Brain** in SKILL.md reads, the absolute path of one executable. Not set means not available, even with a `qmd` on the PATH: naming it is the user's consent.

## What Atlas never does on its own

Install QMD, or run `{QMD} embed` or `{QMD} pull`: they may download models or send note text to an embedding service, so vectors are the user's setup, and QMD's "Run 'qmd embed'" hints are for the user. Nor run `{QMD} update` without `ATLAS_QMD_REFRESH=1`.

## Commands

- Run every QMD command from the brain folder, so a `.qmd` index in the project you happen to be in is not used instead.
- Write the lines yourself. Each `lex:` line is a set of words that must all appear; several lines are alternatives. The `vec:` line is the question as you would ask a person, in any language: a Spanish question finds English notes. It goes next to the keyword lines, never instead of them; with no vectors embedded, QMD skips it.
- Don't use the automatic modes unless the user asks (`{QMD} query "question"` without lines, `vsearch`): they find fewer notes and need QMD's models on the machine. Pass `--no-rerank`.
- Stay inside the brain: if some collections live outside `{BRAIN_PATH}`, pass `-c <name>` for each one inside it, on every search (`{QMD} collection list` names them; `{QMD} collection show <name>` prints `Path:`, and `Include:`, where a `no` means the user leaves it out of searches: so do you). If none is inside, use grep.
- Stay inside the scope: when the request is about one project's or one client's folder, grep that folder, as the routing table in `SKILL.md` says. A request about a client with no folder named ("everything about Acme") is brain-wide.
- Results are `score,path`, then the folder's context when the user wrote one. A `qmd://` path instead means the file moved or was deleted after the last index. `--format json` adds the title, the line and a snippet. Options go after the command.

## Freshness

QMD answers from its index, which can be behind the files. With `ATLAS_QMD_REFRESH=1`, run `{QMD} update` once, before the first search of a session; the plugin's hook also runs it after an agent writes a note (in Claude Code, and in Codex when `atlas-core` is installed as a Codex plugin and its hook is trusted). Either way, use grep for a note written a moment ago: it may not be in the index yet.
