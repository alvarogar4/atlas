# .compound

This folder is used by [atlas-compound](https://github.com/alvarogar4/atlas/tree/main/plugins/atlas-compound), the improvement loop for agent plugins. Install it with `claude plugin install atlas-compound --marketplace alvarogar4/atlas`.

- `views/`: SQL views about this plugin (`*.sql`), loaded by the `analytics` skill.
- `evals/`: the plugin's eval suites and cases, one folder per case for `claude plugin eval`.
- `evals/results/`: a folder `claude plugin eval` writes there holds prompts and answers, and stays out of commits.

Nothing private is kept here. Feedback entries, transcripts and full eval results stay on each user's machine.
