---
name: agentvibe
description: Author, inspect and test bounded .agent programs on VibeLang, including QuickJS tool calls, capability policies, multi-agent teams and offline eval gates.
---

Start with the example matching the operation. The [support desk](examples/support-desk.agent) shows a host-bound credential and a byte-budgeted memory bank. The [review team](examples/code-review-team.agent) connects parallel findings to a bounded revision loop. The [triage router](examples/triage-router.agent) selects a rung and confines workspace reads.

Give each agent a concrete output schema, a literal turn limit and an ordered list of model seats. Use a named toolkit for the handlers the cell can call. Capture Effect platform services when building the toolkit layer so the agent's scope supplies the guarded client. In a cell, inspect the result of a failed tool call before accessing its fields.

Use `AgentName.run(prompt)` with an injected model in tests, `.stream(prompt)` for events, and `.live(prompt)` for the declared provider chain. A scripted layer takes raw JavaScript cell bodies and creates a fresh cursor per provision. Use `Experimental.Test.replay` when the application controls the prompt. Read the [language reference](docs/language.md) for team slots, memory and policy syntax.

Run `agentvibe inspect` to review capabilities and stage links, then `agentvibe check` on the edited file. Handle each ReviewLoop outcome with Vibe's `match`. Store the baseline next to its source. Run `agentvibe eval` during normal development and review score changes before committing the result of an explicit `eval --update`.

## Tested diagnostic

<!-- smithers:examples -->
- A memory bank cannot exceed 65,536 bytes. The compiler reports `AG1002`. [Test](https://github.com/roninjin10/agentvibe/blob/main/test/docs.test.mjs#L23)
<!-- tests c065b620f7d9f75c710d04aa27ff7efa3e84fdfd53d4773d0905bc5b7eedc5ff -->
<!-- /smithers:examples -->
