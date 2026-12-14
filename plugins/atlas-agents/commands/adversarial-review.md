---
description: Run an adversarial review that tries to break the change, on another coding agent
argument-hint: '[--focus "<risk>"]... [--base <ref>] [--scope auto|working-tree|branch] [--agent codex,claude,grok,agy] [--model <m>] [--effort <e>] [--background] [--timeout <minutes>] [--cwd <dir>]'
disable-model-invocation: true
---

Load the `atlas-agents:agents` skill and run its `adversarial-review` command with these arguments, as given: $ARGUMENTS
