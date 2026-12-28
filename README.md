# AgentVibe

[![CI](https://github.com/roninjin10/agentvibe/actions/workflows/ci.yml/badge.svg)](https://github.com/roninjin10/agentvibe/actions/workflows/ci.yml)

Write a bounded agent, a review team and a quality gate in a VibeLang module. AgentVibe checks their declarations, then lets VibeLang 0.0.16 typecheck and compile the program. The emitted JavaScript uses Effect 4.2.1 and Vibe's real experimental runtime.

```ts
schema Assignment { queue: string; confident: boolean }

agent Router {
  model ["openrouter:triage-primary", "cerebras:triage-secondary"]
  system "Route an incident to the responsible team."
  maxTurns 3
  policy { allow ["model:call:*"]; deny ["fs:read:/workspace/secrets/**"] }
  output Assignment
}
```

Each model turn executes a fenced JavaScript cell in QuickJS. The cell can call the agent's typed tools and finish with `done(value)`. Ordinary Vibe functions, schemas, imports and Effect layers work alongside the new declarations.

## Run the examples

From a checkout in a Node 26.15.1 Linux development environment:

```sh
npm ci
npm run build
node examples/run.mjs
npm run eval
```

| Program | What executes |
| --- | --- |
| [Customer support](examples/support-desk.agent) | An eligibility agent and a refund agent, a scoped memory recall, a host-bound POST with an idempotency key, a streamed receipt and two scored business decisions |
| [Code and spec review](examples/code-review-team.agent) | Three concurrent reviewer sessions, a moderator agent and a revision loop that distinguishes approval, a repeated draft and an exhausted budget |
| [Incident triage](examples/triage-router.agent) | A fast classifier, a small specialist and a frontier seat chain. The workspace policy vetoes reads below the secrets directory. |

The examples supply scripted models. The test suite also runs exact prompt replay and exercises HTTP 503 failover using both real provider adapters and a deterministic HTTP peer. Authenticated provider calls are available through the generated agent's `.live` method.

## CLI

```sh
node bin/agentvibe.mjs lower examples/support-desk.agent
node bin/agentvibe.mjs inspect examples/code-review-team.agent
node bin/agentvibe.mjs check examples/*.agent
node bin/agentvibe.mjs build examples/*.agent
node bin/agentvibe.mjs eval examples/*.agent
node bin/agentvibe.mjs prompt
```

Builds place runnable ES modules, declarations and eval companions under `.agentvibe/build`, preserving project-relative paths. A packed installation exposes the same commands as `agentvibe`. Use `npm pack` to produce the installable tarball.

## Verify

```sh
npm test
# After npm ci, on Linux with user and network namespaces:
bash scripts/offline.sh bash scripts/verify.sh
```

The second command runs with only the loopback network interface. It runs the tests and native eval gates, compares complete output from two executions of the three examples, and installs the packed CLI into a separate consumer using npm's offline cache. The regression test modifies the business decision in a temporary copy and asserts the exact native failure diagnostic. [Execution receipts](docs/evidence/README.md)

See the [language reference](docs/language.md) for the lowering contract and the [authoring skill](SKILL.md) for the short workflow.

## Shared lowering contract

The [type-only contract](src/lowering.d.mts) describes the line-based lowerers used by AgentVibe, OntoVibe, PolicyVibe and EthVibe with VibeLang 0.0.16. It lives beside AgentVibe's compiler tooling because that VibeLang release does not export these types. The other dialects pin the file by commit and check its digest offline. Keep dialect-specific analysis and diagnostics in their own modules. When the contract changes, update each pinned copy and run its consumer and source mapping tests with `npm test`.

## Tested diagnostic

<!-- smithers:examples -->
- A memory bank cannot exceed 65,536 bytes. The compiler reports `AG1002`. [Test](https://github.com/roninjin10/agentvibe/blob/main/test/docs.test.mjs#L23)
<!-- tests c065b620f7d9f75c710d04aa27ff7efa3e84fdfd53d4773d0905bc5b7eedc5ff -->
<!-- /smithers:examples -->

[Refresh this example](https://github.com/smithersai/action/blob/40d0826e9f0fab38e189aa64ab8fa6a25af23303/docs/README.md) after changing the test.

## Lowering benchmark

From a checkout with Node 26.15.1, run `npm ci --ignore-scripts` once, then
`npm run --silent bench`. Each sample calls `lower()` from `agentvibe/lower` on
3 checked-in examples. The benchmark reads the files before timing and
doesn't run the generated programs.

Run `npm run --silent bench -- --check` for one pass without warmups or timing
samples. Both commands verify the output digest and reject an agent missing its
output type and exceeding the 100-turn limit (AG1001 at 1:1, AG1001 at 3:3). The
JSON names the failing input in `rejected`. A missing or unexpected diagnostic
stops the run.

The full benchmark reports import plus the first pass (`firstMs` and `firstCpuMs`),
then 31 whole-corpus wall times after 15 warmups, with median and p95 in
milliseconds. Compare runs on the same machine and Node version with matching
input and output hashes. Every pass checks the generated output outside the
timer. If it changes intentionally, review the code and source mappings before
updating the expected digest in [the benchmark](bench/lower.mjs).
