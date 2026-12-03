---
name: customer-success
description: Customer success for B2B accounts after the sale. Draft or review any message, update, email or report to a client, check an account's health, stage and economic buyer, and run the daily or weekly account review. Use for "draft a message to the client", "reply to X", "update X on Y", "how are my accounts", "where is this account". Calls are the calls skill, and prospects before a contract are the sales skill.
---

# Customer Success

Guidelines for an agent doing customer success work for the account owner (the user): drafting client messages and reviewing accounts. The agent prepares, drafts and evaluates. The user talks to the client.

**Brain level: lookup.**

<!-- BEGIN ATLAS BRAIN CONTRACT (identical in every Atlas skill; scripts/check-brain-contract.sh compares the copies) -->
## Brain

The brain is the user's notes folder (PARA layout: `inbox/`, `projects/`, `areas/`, `resources/`, `archives/`). It is optional. The **Brain level** line above says how this skill uses it. Do this before anything else in the skill:

1. **Level `none`**: this skill needs no brain. Do not look for one and do not load project context: skip rules 2 to 5. A file you are given is just a file, wherever it sits, and rule 6 still applies.
2. **Find the brain.** Use `ATLAS_BRAIN_PATH` if the conversation already gives it. Otherwise read that one key, never the whole config file: `cfg="${ATLAS_CONFIG:-$HOME/.config/atlas/.env}"; if [ -n "${ATLAS_BRAIN_PATH:-}" ]; then printf '%s\n' "$ATLAS_BRAIN_PATH"; elif [ ! -d "$cfg" ] && v="$(sed -nE 's/^[[:space:]]*(export[[:space:]]+)?ATLAS_BRAIN_PATH[[:space:]]*=[[:space:]]*//p' "$cfg" 2>/dev/null)"; then printf '%s\n' "$v" | tail -n 1 | tr -d '\r"' | tr -d "'"; elif [ -e "$cfg" ] || [ -L "$cfg" ]; then echo "CONFIG NOT READABLE: $cfg"; else echo; fi`. The command already drops quotes; expand a leading `~/`. Read any other `ATLAS_` key the same way, one key per command. Then:
   - `CONFIG NOT READABLE` came back: the config file is there but could not be read, so nobody knows whether a brain is configured. Stop. Show the path, and write nothing until the user fixes it or tells you where to work.
   - Nothing came back: no brain is configured. Rule 5 applies.
   - A value that is not an existing folder: a brain is configured but was not found. Stop. Show the value and where it came from (the conversation, the environment, or the file the command read: print `${ATLAS_CONFIG:-$HOME/.config/atlas/.env}`, never assume the default path), say so, and write nothing until the user fixes the path or tells you where to work.
   - An existing folder: that is the brain, written `{BRAIN_PATH}` in this skill's files.
3. **Level `lookup`**: no project is needed. Before you draft or answer, search the brain for the account, person or topic and read what you find. Save where the brain's layout or the user says.
4. **Level `project`**: resolve the project first (the **Project** section of this skill). Then read, when they exist, `{PROJECT_PATH}/STRUCTURE.md`, `{PROJECT_PATH}/AGENTS.md` and `{PROJECT_PATH}/context.md`, then the notes the task touches. `STRUCTURE.md` and the project's own files win over this skill's defaults. If the project declares an external knowledge source, query it as well as the folder.
5. **No brain configured**: work in the current folder with the same layout, as if it were the brain or the project root. Say so once at most, and never ask the user to set a brain up. Never commit or push there unless the user asks: that folder is whatever checkout the session started in.
6. **An explicit output path from the user wins** over every rule above.
7. **Links between notes.** A note you save in the brain carries a `related` list in its frontmatter: the brain notes it builds on or sums up (the dailies of a weekly review, the context and strategy a decision rests on, the siblings of a content file), as vault-root wikilinks, `related:` then lines like `  - "[[areas/reviews/2026-W48/2026-11-27.md]]"`. Add it even when this skill's template leaves the field out. With no brain configured, link the same way from the current folder.
8. **To-dos.** A to-do (an action with a due date) goes into the user's own task or to-do tool when they have one: their setup, rules or memory name it. If that tool exists but cannot be reached now, do not fall back: list the to-dos in your reply so the user can add them. With no tool at all, keep it in `{BRAIN_PATH}/.todos/{YYYY-MM-DD}.md`, one file per due date (with no brain configured, `.todos/` in the current folder); writing there needs no project check. One line per to-do: `- [ ] {to-do}. Goal: {the outcome that marks it done} ({where it came from})`; in the user's own tool the goal goes in the to-do's notes. Done: tick it and add the day, `- [x] {to-do}. Goal: {goal} ({where it came from}) done {YYYY-MM-DD}`. A new date: move the line to that date's file and add `moved from {YYYY-MM-DD}`, after reading both files, leaving their other lines as they are. A to-do has one live copy: change it where it is, never add a second. The open to-dos are the unticked lines in the files dated today or earlier. No other note holds a to-do: a note that mentions one points to where it lives.
9. **Git.** When the brain, or a project repository inside it, is a git repository, a change you save there lands on its default branch right away: once the step that saves it is done (and any wait the workflow sets is over), commit only the files this task changed and push. No feature branch and no pull request for brain notes. Resolve the repository first (`git -C {folder} rev-parse --show-toplevel`): a project can be its own repository inside the brain, with its own remote. If the checkout is on another branch, ask before committing. If the push is rejected, merge the remote branch in and push again; never force-push. A project's own `AGENTS.md` or `STRUCTURE.md`, or a protected branch on its remote, wins over this rule. With no brain configured, rule 5 applies: no git.
10. **Shared brains get no private material.** A repository or knowledge source that other people read (a team's project repository inside the brain, a team brain behind an MCP server) gets only what belongs to that project. Personal material stays in the user's own brain: their reviews and journal, career, health and money, feedback about people, their view of the team, and anything they told you in confidence. Before you commit to a shared repository or write to a shared source, check what the change adds. If any part may be personal, or you are not sure the team should see it, ask the user before you commit: git history keeps it even after a later delete.
<!-- END ATLAS BRAIN CONTRACT -->

## Context

This skill is the method only. Before running a workflow, get from the calling context (conversation, CLAUDE.md, the user's knowledge base):

| Needed | Used for |
| --- | --- |
| The account and its owner | Whose voice the drafts are in; whether the user owns it |
| Where client material lives (folder, doc, CRM) | Reading history, saving briefs and outcomes |
| The per-account doc (`reference/lifecycle.md`) | Stage, economic buyer, roadmap, risks |
| The thread or call notes in question | The facts to work from |
| The user's task system, or `.todos/` (rule 8 of **Brain**) | Where action items go |

If something is missing, look for it first (search the knowledge base, read the client folder). Ask the user only for what can't be found, in one question.

## What to read

| What the user wants | Read |
| --- | --- |
| Draft or review any client message, update or report | `workflows/client-update.md` |
| Check accounts (daily organization, weekly review) | `workflows/account-review.md` |
| Prepare, read or follow up a call | the `calls` skill (`../calls/workflows/call.md`) |
| Where is this account, what moves it on | `reference/lifecycle.md` |
| Qualify a lead, scope a PoC, write a proposal (for a renewal or an expansion too) | the `sales` skill |

### Intent detection

- "draft a message to X", "reply to X", "update X on Y" → Client update
- "how are my accounts", account lines in a daily or weekly review → Account review
- a prospect before a contract → the `sales` skill
- a proposal for a client, including a renewal or an expansion → the `sales` skill (`../sales/workflows/proposal.md`)

## Principles

Apply these as tests: every draft is checked against them, and every call is read against them.

1. **Business reason**: answer why they asked, not only what they asked.
2. **Money**: tie every improvement to cost, revenue or what their users feel.
3. **Shape**: every update = what happened + impact + plan + rough timeline.
4. **Clarity**: the customer knows less about the technology than we do. Correct terms, explained once.
5. **Engagement**: a happy customer is a responsive one. Silence is a risk signal: unengaged customers churn quietly.
6. **Economic buyer**: the person who owns the contract must hear about progress, not only the engineers.
7. **Free to leave**: keep customers by being worth it, never by lock-in or pressure.
8. **Ownership**: one owner per account. NRR is the honest metric.

## Rules

- Never send anything to a client, a prospect or a teammate. Draft it; the user sends.
- Never promise a date, a price or a result the team has not agreed. Write "we'll confirm by X" instead.
- Never invent a fact about an account. A missing fact is marked `[to confirm]` in the draft.
- Every action item becomes a dated to-do in the user's task system (rule 8 of **Brain**: their own tool, or `.todos/`), never a loose note.
- This skill is method only. It holds no accounts, names or client data, and none may be written into it.
- No client messages on weekends unless the matter is urgent.

## Error handling

- **No per-account doc**: work from the client folder and offer to start the doc (`reference/lifecycle.md`).
- **Conflicting facts** (notes vs. thread vs. doc): show the conflict to the user and use the most recent source until they decide.

## Where things are saved

Client and prospect material stays where the user already keeps it. Use, in order: the path the user gives; the folder the account already has (the Brain block's search finds it); the current folder, when it is that account's folder. If none of these exists, ask once where this account's material should live. Inside an account's folder, `account.md` is the per-account doc and `calls/{YYYY-MM-DD}-{type}.md` holds a call brief with its outcome. A draft message is shown in chat and saved only when the user asks.

## Works with

**Writing.** Before you draft any text a client or a prospect will read, load the `atlas-writing:humanizer` skill if it is available and write under its rules; when the draft is a file, ask it for its lint report too. A draft that lives only in chat is not saved anywhere: if you write it to a temporary file to lint it, delete that file in the same command (`f=$(mktemp); ...; rm -f "$f"`). If it is not available, write a plain draft: short sentences, no filler, no sales adjectives.

**Account history.** The Brain block already says to search the brain for the account first. If the `atlas-core:second-brain` skill is available, use its search routing for that search. If it is not, search the folder for the account's name with grep. With no brain and no notes, work from what the user gives you and mark what you could not check as `[to confirm]`.

## Outside Claude Code

Names such as `atlas-writing:humanizer` are Claude Code names: the part after the colon is the skill or agent to use. A sibling skill of the same plugin sits next to this one (`../<skill>/`). An agent is defined by the `agents/<name>.md` file its step names: if you can start a subagent with your own prompt, use that file's body as the prompt; otherwise follow the file yourself and keep its output format. Ask the user with your question tool if you have one, otherwise in plain text, one question at a time.
