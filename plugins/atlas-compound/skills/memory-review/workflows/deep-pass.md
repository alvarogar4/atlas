# Workflow: Deep pass over transcripts

`{SKILL_DIR}` is the `memory-review` skill's folder. This pass follows `workflows/review.md` and uses its commands.

Only when the user asks for it and names the folder. It looks for something the user explained or corrected in several sessions that no memory or instruction file holds.

1. Confirm the folder and how far back to look. Read nothing outside it.
2. Search the user's own turns for corrections and repeated explanations by phrase, and open only the matches. Never read sessions end to end.
3. Keep a candidate seen in two sessions or more that nothing in the inventory already says.
4. Run the inventory with the same options plus `--file <destination>` and keep the destination's `sha256`, or note that it does not exist. Present each candidate like an item, labeled `new-1` and so on, with a one-line quote, the number of sessions, the proposed text and its place by the placement table of `reference/verdicts.md`. **Stop and wait.**
5. For an approved candidate, run the inventory again: the destination still has the hash you kept (or still does not exist), and none of its entries says the same. Then follow steps 4.3 to 4.5 of `workflows/review.md` with that hash (or `--expect absent`), writing the approved text only. When a check fails, show the candidate again and **Stop and wait.** No other transcript text goes into any file.
