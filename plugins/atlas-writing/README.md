# atlas-writing

Two skills for any text another person will read: `humanizer` removes the patterns that make it read as machine-written, and `translator` translates it so it reads as written by a native speaker.

| Skill | What it does | Example request |
| --- | --- | --- |
| `humanizer` | Applies 43 AI-writing patterns while you write, edit or review a text. Its linter then checks the file and blocks on the patterns that need no judgement: em dashes, curly quotes, emoji, stock phrases | "Humanize this email before I send it" |
| `translator` | Translates into any language with 22 patterns against literal translation, false friends, calques, omissions and broken formats, plus locale files for Spanish and German. Spanish from Spain by default, and it also reviews a translation you already have | "Translate this post into Spanish" |

Both work on the text or the file you give them and need no knowledge base. The linter checks only the patterns a text search can find, so a clean report does not replace reading the draft.

The plugin has no agents.

## Install

```bash
claude plugin install atlas-writing --marketplace alvarogar4/atlas
```

This adds the Atlas marketplace first when you have not added it yet. Inside a session, once it is added: `/plugin install atlas-writing@atlas-marketplace`.

## Works best with

Nothing. It is used by `atlas-marketing` (required), `atlas-customers` and `atlas-media`. `atlas-marketing` runs the humanizer on every draft and review. The other two load it when it is installed and work without it.

License and commercial terms: https://github.com/alvarogar4/atlas/blob/main/LICENSE.md

Configuration: https://github.com/alvarogar4/atlas#configuration
