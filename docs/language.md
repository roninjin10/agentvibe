# The .agent language

A module is a VibeLang module with contextual declarations at module scope. Each declaration below exports its binding. An explicit `export` is also accepted. Identifiers such as `agent` remain available in ordinary expressions, parameters and property names. Separate fields with semicolons or commas, or start the next field on a new line. Bracketed expressions can span lines. Expressions run under Vibe's native type and Effect checks.

## Agents and tools

```ts
schema Reply { answer: string }
toolkit Orders = orderToolkitWithHandlers
memory Notes { bank "agent-orders"; maxBytes 2048 }
policy DeskAccess { allow ["memory:read:agent-orders", "model:call:*"]; deny [] }
secret REFUND_KEY { hosts ["refunds.example.com"]; methods ["POST"] }

agent Desk {
  model ["anthropic:claude-sonnet-5-5", "openai:gpt-6.2-sol"]
  system "Resolve the order using the available evidence."
  maxTurns 4
  tools [Orders]
  secrets [REFUND_KEY]
  policy DeskAccess
  memory Notes
  output Reply
}
```

A toolkit declaration binds an ordinary Effect toolkit with handlers, or an Effect yielding that toolkit. Multiple named toolkits merge with `Experimental.Tools.merge`. Each custom tool specifies parameter and success schemas. A malformed cell argument produces a failed tool result before the corresponding handler runs.

The generated `Desk.run(question)` returns an Effect requiring a language model and any services used by its tools, memory or secrets. Its result carries typed `output`, `turns` and `usage`. `Desk.stream(question)` requires the same services and emits events ending in `Finished`. `Desk.model` is the ordered `Experimental.Model.use` layer. `Desk.live(question)` provides it for a run. The adapters read Effect configuration when the layer is built. A seat has the form `provider:modelId`; supported provider names are `anthropic`, `openai`, `cerebras`, `openrouter` and `vercel`. The provider decides which model IDs it serves.

A policy uses upstream capability patterns. Both entry points apply an attenuated allow ceiling and an unattended policy. Deny rules veto matching allows. The default allow list is empty. Give a live seat the corresponding `model:call:<modelId>` permission. The runtime wraps installed platform services with `Experimental.Capability.guard` and uses a grant store for pure agents. Tool implementations are trusted host code. Capture services from the scope that builds the toolkit. A handler that directly calls Node APIs takes responsibility for those operations itself.

A secret declaration is a binding for `Experimental.Secrets.egress`. An agent lists the bindings its tools need. The handler obtains a placeholder with `Experimental.Secrets.placeholder(name)`. The egress layer resolves it in headers for an allowed HTTPS host and method and scrubs response echoes. Bind individual operations using the agent's capability policy. The support example supplies a fixture vault and an in-process refund peer. Its integration test substitutes a loopback HTTP peer after the HTTPS host and method checks.

The inline memory form is `memory "agent-orders" maxBytes 2048`. Named and inline banks use the same validation. Before either entry point asks the model, it recalls matching rows under the budget and appends their text to the question. The budget counts the UTF-8 JSON representation of recalled rows. It applies to recall, independently of store retention. Persist facts explicitly with `Experimental.Memory.remember` and provide a shared store across calls. `Experimental.Memory.test` lasts for its layer scope; a production application can provide `Experimental.Memory.layerSql()` over its SQL client.

## Teams

`team Review pattern panel { ... }` exports a function taking a string. Use `team Review(ticket: Ticket) pattern panel { ... }` to specify a single typed input. Types such as `Record<string, number>` may contain commas. Stage expressions use ordinary Vibe or TypeScript. The compiler passes the stages to the matching `Experimental.Patterns` function.

| Pattern | Required slots | Other slots and bound |
| --- | --- | --- |
| `panel` | `panelists`, `moderator` | `concurrency`. One panel round. The moderator receives named opinions. |
| `reviewLoop` | `produce`, `review`, `revise` | `stall { rounds: 2 }` enables repeated-output detection. `maxRounds` limits reviews. |
| `debate` | `proponent`, `opponent`, `judge` | `maxRounds` supplies the native `rounds` option. |
| `escalation` | `rungs` | `accept`, `fallback`. The literal rung list plus an optional fallback must fit the declared budget. |
| `saga` | `steps` | `onFailure`. The literal step list must fit the budget. Compensations run in reverse completion order. |

Every team declares an integer `maxRounds` from 1 through 100. A ReviewLoop returns a tagged union. The [review program](../examples/code-review-team.agent) matches `Approved`, `Stalled` and `Exhausted` and exposes the last draft in every branch. Each nested agent has its own turn bound.

## Eval suites

```ts
eval RefundQuality for ticket {
  cases [{ name: "eligible-order", input: [41], expected: "R-41" }]
  scorers [Experimental.Scorer.exact]
  gate { min 1, tolerance 0 }
}
```

The target is a named Effect function. Each case supplies its positional arguments in `input`. A suite requires nonempty array literals for both `cases` and `scorers` and a numeric minimum between 0 and 1. Both lists allow a trailing comma and reject holes and spreads. Tolerance can also be set between 0 and 1. The lowering exports the native suite from the main module. The companion `*.eval.vibe` default-exports the suites for that source. A successful rebuild removes obsolete companion outputs for the requested entries. The compiler tracks generated files under `.agentvibe/suites` so a partial build preserves other entries and manually modified outputs.

Run `agentvibe eval --update file.agent` to write a baseline beside the source. Commit the reviewed `*.eval.baseline.json`. Normal `agentvibe eval file.agent` requires that baseline, forwards the native report and exit status, and keeps the committed file intact. The runtime distinguishes passing (0), failing or regressed (1) and inconclusive (5). A sibling `*.eval.recording.json` is staged when present. Use `Experimental.Test.replay` for application-authored prompts or a fresh `scripted([...cellBodies])` layer from `agentvibe/testing` for agent-loop turns.

## Diagnostics and projection

| Code | Repair |
| --- | --- |
| AG1000 | Correct an unknown or duplicated field, malformed declaration or capability list. |
| AG1001 | Declare an integer `maxTurns` from 1 to 100 and an output schema. |
| AG1002 | Use a `flow-`, `agent-`, `user-` or `global-` bank with an explicit byte budget from 1 to 65536. |
| AG1003 | Supply a nonempty literal array of supported provider seats. |
| AG1004 | Choose a known team pattern and supply its slots and a finite round bound. |
| AG1005 | Bind each toolkit, policy and secret in this module. Give secrets explicit hosts and methods. |
| AG1006 | Supply cases, scorers and a gate minimum. |

`import { lower } from "agentvibe/lower"` exposes the pure, synchronous VIP-84 interface. Pass `{ fileName, source }`; the result is `{ code, diagnostics, segments }`. Copied spans use one-based lines and UTF-16 columns. Source and lowered code have the same number of lines, including CRLF inputs. The CLI maps native errors in copied spans back to their source columns. Generated text uses a line-level fallback.

VibeLang 0.0.16 uses the CLI projection for custom extensions. Relative `.agent` imports, including those in `.ts` and `.vibe` helpers, become `.vibe` imports in a temporary project. This includes dynamic imports with a literal string or a template without substitutions. Package paths such as `pkg/child.agent` stay unchanged. Run commands from the project root. Relative modules inside that root and installed package imports resolve through the normal toolchain. Use an ESM project with Node 26.15.1 or newer. The generated check configuration activates `"vibe": { "experimental": ["builtins"] }`. [VIP-84 proposal](https://github.com/smithersai/vibelang/blob/vibe/docs/design/vips/0084-project-file-types.md)

`inspect` lists agents, resolved policy and memory declarations, model order, team slot expressions and edges found in module-local functions. Computed calls and external implementations require reading the corresponding stage.

## Tested diagnostic

<!-- smithers:examples -->
- A memory bank cannot exceed 65,536 bytes. The compiler reports `AG1002`. [Test](https://github.com/roninjin10/agentvibe/blob/main/test/docs.test.mjs#L23)
<!-- tests c065b620f7d9f75c710d04aa27ff7efa3e84fdfd53d4773d0905bc5b7eedc5ff -->
<!-- /smithers:examples -->
