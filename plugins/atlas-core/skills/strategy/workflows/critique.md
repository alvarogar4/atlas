# Workflow: Critique on request

When the user asks for a plan, an internal proposal or a strategy document to be challenged ("poke holes in this", "review this plan", "what am I missing"), start the `critic` agent. Give it the document and the criteria the user cares about, not your own opinion of it. The critic starts with an empty context and cannot see this conversation, so a document the user pasted, or one that is not saved anywhere, goes into the prompt whole:

```
subagent_type: atlas-core:critic
prompt: "Document to critique: {what it is, in one sentence}
Criteria and constraints: {what the user says it has to achieve; ask one question if they have not said}
The document:
{its full text, pasted, when the user pasted it or it is not saved as a file; otherwise 'see the first path below'}
Material to read (absolute paths): {the document when it is a file, then what it depends on; or 'none'}
Project root: {PROJECT_PATH, or 'none'}
Knowledge source: {the external source the project's AGENTS.md or STRUCTURE.md declares, as that file names it; or 'none'}

Return the Critique block defined in your instructions. Do not create or change any file."
```

Relay its block in full. Add your own view after it, marked as yours. If the `atlas-core:critic` agent type is not available, start a fresh generic subagent instead: its prompt is the body of `agents/critic.md` followed by the filled prompt above.

A proposal written for a prospect or a client is a sales document. If the `atlas-customers:sales` skill is available, load it and review the proposal with it instead: it checks the proposal against the sales principles. If it is not, critique it here as any other document.
