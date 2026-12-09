# Accounts

What the `calls`, `customer-success` and `sales` skills share: the rules, where an account lives, its stages, and how to write to it.

## Rules

- Never send anything to a client, a prospect or a teammate. You draft; the user sends.
- Never promise a date, a price or a result the team has not agreed. Write "we'll confirm by X" instead.
- Never invent a fact about an account. Mark a missing fact `[to confirm]` in the draft.
- Every action item becomes a dated to-do in the user's task system (rule 8 of **Brain**), never a loose note.
- These skills are method only: write no account, name or client data into them.

## Context

Work out the account or prospect, who owns it (the drafts are in that person's voice; it may not be the user), where its material lives, and the thread or notes in question. Look for anything missing before you ask; then ask once, for what you could not find.

## Where things are saved

Material stays where the user keeps it. Use, in order: the path the user gives; the account's existing folder (the **Brain** search finds it); the current folder, when it is that account's. With none of these, ask once where it should live. In the account's folder, `account.md` is the per-account doc and `calls/{YYYY-MM-DD}-{type}.md` holds a call's brief and outcome. A draft message is shown in chat and saved only when the user asks.

## Account history

Search for the account first, with the search routing of `atlas-core:second-brain` when it is available, otherwise with grep for its name in the folder. With no brain and no notes, work from what the user gives you and mark what you could not check `[to confirm]`. When notes, thread and doc disagree, show the conflict to the user and use the most recent source until they decide.

## Lifecycle

| Stage | Moves on when | Watch |
| --- | --- | --- |
| Lead | Qualified interest, a named problem | |
| Pre-sale | A PoC is scoped with success criteria, or the contract is signed without a PoC (straight to Onboarding) | Criteria written down |
| PoC | Criteria met, contract signed | |
| Onboarding | Kickoff held: business goals + roadmap to production. The handover point. | Offer a weekly call |
| Live | Production traffic on us, as in the roadmap | % of traffic live |
| Growth | More workloads or traffic | |
| Renewal / expansion | Renewed or expanded | NRR |

Lead, Pre-sale and PoC belong to the `sales` skill; from Onboarding on, to `customer-success`. Signing → go-live is the riskiest window.

## Per-account doc

A sheet is fine. Fields: stage, economic buyer + last contact, % of traffic live, business goals, roadmap to production, risks, next update due. Start with the 5 biggest accounts. With no doc, work from the account's folder and offer to start one.

## Writing

Before you draft any text a client or a prospect will read, load `atlas-writing:humanizer` if it is available and write under its rules; for a draft in a file, ask it for its lint report too. Without it, write plain: short sentences, no filler, no sales adjectives. A draft that lives only in chat is not saved: if you write it to a temporary file to lint it, delete that file in the same command (`f=$(mktemp); ...; rm -f "$f"`).

No client messages on weekends unless the matter is urgent. This limits when the user sends, not when you draft.
