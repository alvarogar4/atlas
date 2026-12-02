# atlas-customers

Three skills for the work around a prospect or a client: the calls, the sale before the contract, and the account after it.

| Skill | What it does | Example request |
| --- | --- | --- |
| `calls` | Prepares an external call, reads it afterwards from notes or a transcript, and follows up with a recap and to-dos | "Prep the call with Acme tomorrow" |
| `customer-success` | Drafts and reviews messages to a client, checks an account's health, stage and economic buyer, and runs the daily or weekly account review | "Draft a reply to Acme about the delay" |
| `sales` | Qualifies a lead, scopes a proof of concept with written success criteria, writes or reviews a proposal, follows up, and reviews the pipeline | "Is this lead worth pursuing?" |

Before a contract is signed, the work belongs to `sales`. From onboarding on, it belongs to `customer-success`, apart from proposals: `sales` writes those for renewals and expansions too. `calls` serves both sides.

The plugin has no agents. Each skill prepares and drafts, and you send. The skills hold method only: no accounts, names or client data.

## Install

```bash
claude plugin install atlas-customers --marketplace alvarogar4/atlas
```

This adds the Atlas marketplace first when you have not added it yet. Inside a session, once it is added: `/plugin install atlas-customers@atlas-marketplace`.

## Works best with

- `atlas-writing` for drafts. Without it, the drafts are plain.
- `atlas-core` for its search routing over the account's history. Without it, a configured brain is still searched for the account, with grep. Only with no brain and no notes does it work from what you give it.

License and commercial terms: https://github.com/alvarogar4/atlas/blob/main/LICENSE.md

Upgrading from 3.x and configuration: https://github.com/alvarogar4/atlas#upgrading-from-3x
