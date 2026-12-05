# Identify the target of a fix

The feedback says what went wrong and where it was seen. This file is how you decide which file to change. Have at hand: the issue (pattern, expected behavior, plugin, component, category), the entry when this machine has it (observed workflows, analysis), and the repository's own rules.

## Decision order

Work down the list and stop at the first step that fits. The order runs from the most specific component to the most general, because a fix in a general place loads into every session and still misses the component that misbehaved.

### 1. A skill

A skill was loaded in the session (the entry's observed workflows), or the issue names one as the component.

- Read the skill's `SKILL.md` and the workflow, reference or template file the behavior came from.
- The text asks for the behavior, or leaves out what would have prevented it → the target is that file. Prefer the file the step lives in (`workflows/<name>.md`) over the `SKILL.md` that routes to it.
- The behavior is a pattern no existing skill covers, and it will come up again → a new skill, in the plugin the feedback is about.

### 2. A command

The user typed a command that led to the behavior, or the issue names one.

- Read the command file.
- A step is wrong, missing or ambiguous → the target is that command file.

### 3. An agent or a hook

A subagent did the work, or the problem is something that must hold on every tool call.

- The agent's own instructions caused it → the target is the agent's definition file.
- The problem is a check that an instruction cannot guarantee (a file that must never be written, a command that must always be validated) → a hook is the better target than more instructions. Say so in the proposal: a hook runs code on the user's machine, so it always goes to the user as a question first.

### 4. A new component

No existing component owns the behavior. Decide what would: a new skill for a way of working, a new command for a fixed sequence the user starts, a new agent only when a workflow step would call it by name. Check first that nothing similar exists:

```bash
grep -rn "<a phrase that describes the behavior>" <repository> --include='*.md' | head -20
```

### 5. The instruction file, last

The repository's `CLAUDE.md` or `AGENTS.md` is the target only when all of these hold:

- no skill, command, agent or hook was involved;
- the problem shows up in every kind of task in that repository, not in one workflow;
- no more specific component could hold the fix.

It is the right place for facts about the repository itself: its layout, the runtime and tools it expects, conventions that apply to every change. It is the wrong place for a coding standard, a workflow step or tool guidance: those belong in a skill or a command.

## Where components live

| Component | In a plugin | In a repository's own files |
| --- | --- | --- |
| Skill | `skills/<name>/SKILL.md`, with `workflows/`, `reference/`, `templates/`, `tools/` | `.claude/skills/<name>/SKILL.md` |
| Command | `commands/<name>.md` | `.claude/commands/<name>.md` |
| Agent | `agents/<name>.md`, or the skill's `agents/` folder | `.claude/agents/<name>.md` |
| Hook | `hooks/hooks.json`, or the file the `hooks` field of `.claude-plugin/plugin.json` names, and the script it starts | the repository's settings |
| Instruction file | none | `CLAUDE.md` or `AGENTS.md` at the root |

The repository's own layout wins over this table: read its instruction file first.

## Which repository

The issue already sits in a repository, and the change is made there. Two cases need a second look:

- The feedback is about a plugin, and the fix is specific to one project that uses it → the plugin stays as it is. The fix belongs in that project's own files, which is another repository: say so instead of changing the plugin.
- The feedback is about a repository's own files, and the cause is in a plugin it uses → the fix belongs in the plugin's repository: say so, and offer to file feedback there.

## Check the target

- For an update or a removal, the file exists: `ls <path>`.
- For a new file, the folder exists or the layout says where it goes.
- The same instruction may live in more than one place. Search for it before you settle: `grep -rn "<the instruction's key phrase>" <repository>`. Every copy is part of the target.

## What you return

```
Target: <exact file path, or several>
Change: create | update | remove
Confidence: high | medium | low
Why: <one sentence that ties the target to the cause>
```

| Confidence | Meaning |
| --- | --- |
| high | The issue or the entry names the component, and its text shows the cause |
| medium | The component is clear and the cause is a reasonable reading of its text |
| low | A guess between two or more candidates: ask the user before changing anything |
