# Obsidian Bases reference

A `.base` file is a saved query over the notes, shown in Obsidian as a filtered, sorted, computed view: a table, cards or a list. It is YAML, sits next to regular notes without changing them, and reads their properties (frontmatter) and file metadata. Use one for a project dashboard, content tracking (drafts by channel, review status), a competitor overview or inbox triage.

The worked example is `templates/dashboard.base`, the dashboard every new project gets (`entities/project.md`).

## Schema

```yaml
filters:                    # Which notes to include
  and: []                   # All conditions must match
  or: []                    # Any condition can match
  not: []                   # Exclude matching notes

formulas:                   # Computed properties
  name: 'expression'

properties:                 # Display customization
  property_name:
    displayName: "Label"

views:                      # One or more visual layouts
  - type: table | cards | list
    name: "View Name"
    limit: 10               # Optional: cap results
    order:                   # Properties to show
      - file.name
      - property_name
      - formula.name
    groupBy:                 # Optional: group by property
      property: status
      direction: ASC
    summaries:               # Optional: aggregate values
      property: Average
```

## Filters

```yaml
# A single condition
filters: 'status == "active"'

# and (all must match) and or (any can match) take a list, and nest
filters:
  and:
    - file.hasTag("content")
    - or:
        - 'type == "draft"'
        - 'type == "review"'

# not excludes
filters:
  not:
    - file.hasTag("archived")
```

Functions: `file.hasTag("x")`, `file.hasLink("x")`, `file.inFolder("x")`. Operators: `==`, `!=`, `>`, `<`, `>=`, `<=`, `&&`, `||`, `!`.

## Properties

Note properties come from frontmatter and are named directly: `status`, `type`, `tags`, `project`, `captured`. File properties:

| Property | Type | Description |
|----------|------|-------------|
| `file.name` | String | File name |
| `file.basename` | String | Name without extension |
| `file.path` | String | Full path |
| `file.folder` | String | Parent folder |
| `file.ext` | String | Extension |
| `file.size` | Number | Size in bytes |
| `file.ctime` | Date | Created time |
| `file.mtime` | Date | Modified time |
| `file.tags` | List | All tags |
| `file.backlinks` | List | Files linking to this |

## Formulas

```yaml
formulas:
  age: '(now() - file.ctime).days'                                   # days since created
  status_icon: 'if(status == "active", "🟢", if(status == "draft", "🟡", "⚪"))'
  created: 'file.ctime.format("YYYY-MM-DD")'
  days_left: 'if(deadline, (date(deadline) - today()).days, "")'     # guard a property that may be empty
  words: '(file.size / 5).round(0)'
  channel: 'file.basename.replace("3_draft-", "")'
```

Functions: `date(string)`, `now()`, `today()` (the date at 00:00), `if(cond, true, false?)`, `duration(string)`. A filter can match a regular expression: `'/^3_draft/.matches(file.basename)'`.

Date subtraction returns a Duration, not a number. Take a field first (`.days`, `.hours`), then round: `(now() - file.ctime).days` and `(date(due) - today()).days.round(0)` are right, and `(now() - file.ctime).round(0)` fails.

Summaries: `Average`, `Sum`, `Min`, `Max`, `Median` (numbers); `Earliest`, `Latest` (dates); `Filled`, `Empty` (count non-empty or empty), `Unique` (count distinct values), for any type.

## Embedding

```markdown
![[dashboard.base]]
![[dashboard.base#Content Pipeline]]
```

The second form embeds one view.

## YAML quoting and errors

- Single quotes for a formula that contains double quotes: `'if(done, "Yes", "No")'`. Double quotes for simple strings: `"My View"`. Escape nested quotes properly.
- **YAML syntax error**: check for unquoted special characters (`:`, `#`, `[`, `]`).
- **Missing formula**: every `formula.X` in `order` needs a matching `formulas:` entry.
- **Null property crash**: guard with `if()`, as `days_left` above does.

Docs: [syntax](https://help.obsidian.md/bases/syntax), [functions](https://help.obsidian.md/bases/functions), [views](https://help.obsidian.md/bases/views).
