# Content themes

A theme is a topic area the project writes about, with its audience, channels, objective and guidelines. Calendar planning measures coverage against themes, research matches topics to their keywords, and writing takes their tone and key messages.

One file per theme, `{PROJECT_PATH}/marketing/themes/{slug}.md`, from `templates/theme.md`; archived themes sit in `themes/_archived/`. The slug is the name in lower case, spaces as hyphens, keeping only `a-z`, `0-9` and `-`.

- **Create**: gather the required fields interactively: an overview of a sentence or two, the target audience, the channels (mark the primary one), the objective (awareness, leads, conversions or retention), the tone, 3 key messages and the frequency. If the slug exists, ask: overwrite or cancel. In `related`, list the audience files, `brand-voice.md` and the strategy. A price, a result or any claim the project's files do not back is marked `[to confirm]`, never guessed, and your reply lists them. After saving, lint the file with `atlas-writing:humanizer` when available and fix its blocking hits: posts copy a theme's wording.
- **List**: a table of the active themes (not `_archived/`) with name, objective, frequency and channels.
- **Edit**: find it by name or slug (a fuzzy match is fine), show the current values, ask which sections change and keep the rest. Update `modified`, and `related` when its audience or linked files changed.
- **Archive**: ask first (**Stop and wait.**), then move the file to `_archived/`. It is kept, only hidden from lists.
- **Restore**: move it back from `_archived/` and restore its links.
