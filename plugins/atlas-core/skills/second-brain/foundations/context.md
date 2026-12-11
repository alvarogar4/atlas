# Foundation: Project context

Defines what a project is, by asking the user, and saves it to `{PROJECT_PATH}/context.md`. Run **Brain** and **Project** from SKILL.md first.

1. If `{PROJECT_PATH}/context.md` exists, ask whether to overwrite it.
2. Ask these questions one at a time (with a structured question tool such as AskUserQuestion if your harness has one):
   1. "What is this project/business?" (one sentence)
   2. "What problem does it solve?"
   3. "Who is the target audience?" (brief)
   4. "What makes it unique?" (key differentiator)
   5. "What's the primary goal?" (revenue, growth, awareness)
   6. "What's the current stage?" (idea, MVP, growth, established)
   7. "Any constraints?" (technical, budget, timeline)
3. Fill `templates/context.md`, with a 2 to 3 sentence elevator pitch as its Summary, and write it to `{PROJECT_PATH}/context.md`.
4. Put the summary in the Overview section of the project's `README.md`.
5. Output:

```
Project context defined: {PROJECT_PATH}/context.md

Summary:
- Business: [one sentence]
- Audience: [brief]
- Differentiator: [key point]
- Stage: [current]

Next: Want to define the project strategy?
```
