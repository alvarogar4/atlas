# Audience personas

A persona is one segment of the readers the project writes for: who they are, what they want, what hurts, where they spend time online and which messages reach them. Content planning reads personas to pick channels and messages, and calendar entries point at them.

Each persona is one file, `{PROJECT_PATH}/marketing/audiences/{slug}.md`, from `templates/audience.md`, which also gives the slug rule.

- **Create**: read `context.md` first. Ask for the fields the user has not given: the persona's name ("Technical Tim"), demographics (role, company size or industry), at least 3 goals, at least 3 pain points, where they hang out online, buying triggers, and the messaging that works (topics, tone). If the slug exists, ask: overwrite or cancel. In `related`, list the themes that target this persona, related personas and `brand-voice.md`.
- **List**: a table of every persona with its name, role, key goal and main pain point.
- **Edit**: find it by name or slug, show the current values, ask which sections change and keep the rest. Update `modified`, and `related` when its themes or personas changed.
- **Delete**: ask before deleting. **Stop and wait.**
