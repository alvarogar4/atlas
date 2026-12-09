# Workflow: Blind judges

`{SKILL_DIR}` is the `evals` skill's folder. `score.ts` is run as in `workflows/run.md`, "Score".

`score.ts --judge` asks two models to compare each pair of trials without knowing which version is which: OpenAI through Codex, and Anthropic through Claude Code. Their votes get their own section in the report. They are advisory and off by default, never change a label, and cost model calls. Use them when the code graders cannot see what matters, and say that you did.

For every pair, both providers get the case's task as the agents got it (with the suite's prefix and suffix), its expected answer and `facts`, both answers and both trials' tool calls (what each call was given and returned, so whatever the agents read in the workspace). So only the cases marked `"private": false` are sent: the others are left out and counted in the report, and `--judge` is refused when no case is marked. Mark a case only with the user's yes, for a case whose text and workspace may go to both providers, and before the run: a run is scored only with the cases file it ran on. **Stop and wait.**

The judges get nothing else. Neither keeps a session, and each gets only its own provider's sign-in. The Claude judge has no tool, no MCP server and no plugin. The Codex judge may only read, with no config, in a home of its own whose credential copy is deleted when scoring ends, or with `CODEX_API_KEY` and no copy.
