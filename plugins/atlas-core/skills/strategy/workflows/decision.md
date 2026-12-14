# Workflow: Decision

Records a business decision with its context, options, an independent critique and the rationale, so it can be reviewed later against what happened.

### 1. Gather the context

The decision, the options, the deadline and who is involved. With a project, also read `{PROJECT_PATH}/strategy/strategy.md` and every file in `{PROJECT_PATH}/competitors/`. Look for `*-analysis.md` files: for a project, its strategy folder first, then the brain-level `resources/strategy/`; otherwise only the latter. If none exists, offer to create one first.

### 2. Draft the log

Draft in the conversation only: nothing is written before step 5. Use `templates/decision.md`: the Full Decision Log for a significant decision, the Quick Decision for a smaller one. Add the template's tools where they apply: the Pre-Mortem for a major or high-risk decision, Second-Order Thinking for cascading effects, the Reversibility Assessment when the commitment level is unclear.

### 3. Independent critique

Always for a Full Decision Log; for a Quick Decision, only when the user asks. Start the `critic` agent with the material and the criteria, never your recommendation or the option you lean to:

```
subagent_type: atlas-core:critic
prompt: "Decision to critique: {the decision in one sentence}
Options on the table: {each option with the facts gathered so far, in no order of preference}
Criteria and constraints: {what a good outcome is, the deadline, the budget, how reversible it is, the user's stated priorities}
Draft so far, without its Decision section:
{the log as drafted in step 2, pasted in full here (never a file path), with the Decision section, the scores and totals of the Decision Matrix, and any sentence that states your preference left out}
Material to read (absolute paths): {context.md; strategy/strategy.md; related analysis files; or 'none'}
Project root: {PROJECT_PATH, or 'none'}
Knowledge source: {the external source the project's AGENTS.md or STRUCTURE.md declares, as that file names it; or 'none'}

Return the Critique block defined in your instructions. Do not create or change any file."
```

Wait for the critic. Without the `atlas-core:critic` agent type, start a generic subagent whose prompt is the body of `agents/critic.md` followed by the filled prompt.

### 4. Reconcile

Paste the critic's block into the log under "Independent Critique". Where it disagrees with your recommendation, show the user both and let them choose. Never drop an objection without saying so. An objection never changes a constraint the user set (a deadline, a budget, who decides): put it to the user as a question and keep their constraint until they change it.

### 5. Save

Pick the scope with **Storage** in SKILL.md; the folder and the file name come from `../second-brain/reference/folder-structure.md`.

### 6. Report

```
Decision documented: {path}

Decision: {chosen option}
Key trade-off: {main trade-off}
Critique: {the critic's verdict in one line}

Implementation steps identified: {count}
Review date set: {date}
```
