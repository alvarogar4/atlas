# Accounts

Shared by the `calls`, `customer-success` and `sales` skills.

## What to gather first

Get from the conversation, the instruction files and the user's notes: the account or prospect and who owns it (whose voice the drafts are in, and whether the user owns it), where its material lives, its per-account doc, or its qualification note if one exists, the thread or call notes in question, and the user's task system (rule 8 of **Brain**). Look for what is missing first. Ask the user only for what cannot be found, in one question.

## Where things are saved

Client and prospect material stays where the user already keeps it. Use, in order: the path the user gives; the folder the account already has (the **Brain** rules' search finds it); the current folder, when it is that account's folder. If none of these exists, ask once where this account's material should live. Inside an account's folder, `account.md` is the per-account doc (the lifecycle reference lists its fields) and `calls/{YYYY-MM-DD}-{type}.md` holds a call brief with its outcome. With no per-account doc, work from the folder and offer to start one. A draft message is shown in chat and saved only when the user asks.

## Account history

Search for the account first, as the **Brain** rules say: with the search routing of `atlas-core:second-brain` when that skill is available, otherwise with grep for the account's name in the folder. With no brain and no notes, work from what the user gives you and mark what you could not check as `[to confirm]`.

**Conflicting facts** (notes vs. thread vs. doc): show the conflict to the user and use the most recent source until they decide.

## Writing

Before you draft any text a client or a prospect will read, load the `atlas-writing:humanizer` skill if it is available and write under its rules; when the draft is a file, ask it for its lint report too. Without it, write a plain draft: short sentences, no filler, no sales adjectives. A draft that lives only in chat is not saved anywhere: if you write it to a temporary file to lint it, delete that file in the same command (`f=$(mktemp); ...; rm -f "$f"`).

No client messages on weekends unless the matter is urgent. This limits when the user sends, not when you draft.
