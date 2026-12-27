import test from "node:test";
import assert from "node:assert/strict";
import { analyze } from "../src/lower.mjs";
import { inspect } from "../src/inspect.mjs";

test("inspect resolves policy and memory by name and reports missing memory as null", () => {
  const source = [
    "schema Reply { answer: string }",
    'memory Archive { bank "agent-archive"; maxBytes 512 }',
    'memory Notes { bank "agent-orders"; maxBytes 2048 }',
    "policy Closed { allow []; deny [] }",
    'policy Access { allow ["memory:read:agent-orders"]; deny ["memory:write:agent-orders"] }',
    'agent Desk { model ["openai:fixture"]; maxTurns 2; policy Access; memory Notes; output Reply }',
    'agent Router { model ["openai:fixture"]; maxTurns 1; policy Closed; output Reply }',
    'agent Backup { model ["openai:fixture"]; maxTurns 1; policy Access; memory "agent-temp" maxBytes 128; output Reply }',
  ].join("\n");
  const result = analyze({ fileName: "desk.agent", source });
  assert.deepEqual(result.diagnostics, []);

  const { agents } = inspect(result, source);
  assert.deepEqual(
    agents.map((agent) => agent.name),
    ["Desk", "Router", "Backup"],
  );
  const [desk, router, backup] = agents;
  const named = (name) => result.declarations.find((d) => d.name === name);
  assert.equal(desk.policy, named("Access"));
  assert.equal(backup.policy, desk.policy);
  assert.equal(router.policy, named("Closed"));
  assert.equal(desk.memory, named("Notes"));
  assert.deepEqual(desk.policy.allow, ["memory:read:agent-orders"]);
  assert.deepEqual(desk.policy.deny, ["memory:write:agent-orders"]);
  assert.equal(desk.memory.bank, "agent-orders");
  assert.equal(desk.memory.maxBytes, 2048);
  assert.deepEqual(router.policy.allow, []);
  assert.equal(router.memory, null);
  assert.deepEqual(backup.memory, { bank: "agent-temp", maxBytes: 128 });
});

test("inspect emits one edge per slot reference and keeps different slots distinct", () => {
  const { edges } = inspect(
    {
      fileName: "edges.agent",
      declarations: [
        { kind: "tool", name: "Lookup" },
        {
          kind: "agent",
          name: "Desk",
          slots: { first: "[Lookup, Lookup]", second: "Lookup" },
        },
      ],
    },
    "",
  );
  assert.deepEqual(edges, [
    { from: "Desk", via: "first", to: "Lookup" },
    { from: "Desk", via: "second", to: "Lookup" },
  ]);
});
