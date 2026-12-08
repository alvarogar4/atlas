# Foundation: Project context

A short interview that defines what the project is. Run **Brain** and **Project** from SKILL.md first.

1. If `{PROJECT_PATH}/context.md` exists, ask before overwriting it.
2. Ask, one question at a time (with a structured question tool such as AskUserQuestion if your harness has one):
   1. "What is this project/business?" (one sentence)
   2. "What problem does it solve?"
   3. "Who is the target audience?" (brief)
   4. "What makes it unique?" (key differentiator)
   5. "What's the primary goal?" (revenue, growth, awareness)
   6. "What's the current stage?" (idea, MVP, growth, mature)
   7. "Any constraints?" (technical, budget, timeline)
3. Write `{PROJECT_PATH}/context.md` from `templates/context.md`, with a 2-3 sentence elevator pitch as its Summary, and put that summary in the Overview section of the project's `README.md`.
4. Report:

```
Project context defined: {PROJECT_PATH}/context.md

Summary:
- Business: [one sentence]
- Audience: [brief]
- Differentiator: [key point]
- Stage: [current]

Next: Want to define the project strategy?
```
