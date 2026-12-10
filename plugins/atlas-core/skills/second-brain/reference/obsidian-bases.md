# Obsidian Bases reference

How to write a `.base` file, and the dashboard every new project gets. A base is a saved query over notes, shown in Obsidian as a table, cards or a list. It is YAML, sits next to the notes without changing them, and reads their frontmatter and file metadata. Besides the dashboard, build one on request: content by channel, a competitor overview, inbox triage. Full syntax: [syntax](https://help.obsidian.md/bases/syntax), [functions](https://help.obsidian.md/bases/functions), [views](https://help.obsidian.md/bases/views).

## Schema

```yaml
filters:                    # and / or / not lists, nestable, or one condition string
  and:
    - file.inFolder("marketing/content")
    - or:
        - 'type == "draft"'
        - 'type == "review"'
formulas:                   # computed properties
  age: '(now() - file.mtime).days'
properties:                 # display names
  formula.age:
    displayName: "Days Ago"
views:
  - type: table             # table | cards | list
    name: "View Name"
    limit: 10               # optional cap
    order: [file.name, type, formula.age]   # columns shown
    groupBy:                # optional
      property: status
      direction: ASC        # sort order of the groups: ASC or DESC
    summaries:              # optional, per property
      formula.age: Average
```

- Filter functions: `file.hasTag("x")`, `file.hasLink("x")`, `file.inFolder("x")`; a regular expression matches with `'/^3_draft/.matches(file.basename)'`.
- Frontmatter properties are named directly (`status`, `type`, `tags`); file properties are `file.name`, `file.basename`, `file.path`, `file.folder`, `file.ext`, `file.size`, `file.ctime`, `file.mtime`, `file.tags`, `file.backlinks`.
- Summaries: `Average`, `Sum`, `Min`, `Max`, `Median` for numbers; `Earliest`, `Latest` for dates; `Filled`, `Empty` and `Unique` count values of any type.
- On request: inbox triage is a table of `inbox/` with its age from `file.ctime` (not `mtime`); content by channel is cards of the `marketing/content` drafts (`'/^3_draft/.matches(file.basename)'`) with the channel from the file name, `'file.basename.replace("3_draft-", "")'`.
- Embed a base in a note with `![[dashboard.base]]`, or one view with `![[dashboard.base#Content Pipeline]]`.

## Mistakes that break a base

- Date subtraction returns a Duration, not a number: take a field before rounding. `(date(due) - today()).days.round(0)` works; `(now() - file.ctime).round(0)` fails.
- A property that may be empty crashes a formula: guard it, `'if(due, (date(due) - today()).days, "")'`.
- Every `formula.X` in `order` needs its entry under `formulas:`.
- Quote a formula that holds double quotes with single quotes (`'if(done, "Yes", "No")'`), and quote any value with `:`, `#`, `[` or `]`.

## Default project dashboard template

Auto-generated when creating a project. Placed at `{PROJECT_PATH}/dashboard.base`.

```yaml
filters:
  and:
    - 'file.ext == "md"'

formulas:
  age: '(now() - file.mtime).days'
  status_label: 'if(status == "active", "🟢 Active", if(status == "draft", "🟡 Draft", if(status == "inbox", "📥 Inbox", if(status == "archived", "📦 Archived", "⚪ Other"))))'
  words: '(file.size / 5).round(0)'

properties:
  formula.status_label:
    displayName: "Status"
  formula.age:
    displayName: "Days Ago"
  formula.words:
    displayName: "~Words"

views:
  - type: table
    name: "Recent Activity"
    limit: 20
    order:
      - file.name
      - type
      - formula.status_label
      - formula.age
      - formula.words
    filters:
      not:
        - file.inFolder("archives")

  - type: table
    name: "Content Pipeline"
    filters:
      and:
        - file.inFolder("marketing/content")
    order:
      - file.folder
      - file.name
      - type
      - file.mtime

  - type: table
    name: "Strategy & Competitors"
    filters:
      or:
        - file.inFolder("strategy")
        - file.inFolder("competitors")
    order:
      - file.name
      - type
      - formula.status_label
      - file.mtime
```
