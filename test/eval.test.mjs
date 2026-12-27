import test from "node:test";
import assert from "node:assert/strict";
import {
  readFileSync,
  writeFileSync,
  mkdtempSync,
  cpSync,
  mkdirSync,
  rmSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { inspect } from "../src/inspect.mjs";

test("native eval passes twice, then rejects a changed business decision against the same baseline", (t) => {
  mkdirSync(".agentvibe", { recursive: true });
  const dir = mkdtempSync(".agentvibe/regression-");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const file of [
    "support-desk.agent",
    "support-desk.eval.baseline.json",
    "offline-host.ts",
  ])
    cpSync("examples/" + file, path.join(dir, file));
  const input = path.join(dir, "support-desk.agent");
  const invoke = () =>
    spawnSync(process.execPath, ["bin/agentvibe.mjs", "eval", input], {
      encoding: "utf8",
    });
  const pass = invoke(),
    repeat = invoke();
  const scores = (r) =>
    r.stdout
      .split("\n")
      .filter((s) => s.startsWith("RefundQuality") || s.startsWith("1 suite"))
      .join("\n");
  assert.equal(pass.status, 0, pass.stdout + pass.stderr);
  assert.equal(repeat.status, 0, repeat.stdout + repeat.stderr);
  assert.equal(scores(pass), scores(repeat));
  assert.match(scores(pass), /eligible-order  exact 1.00  \(baseline 1.00\)/);
  const source = readFileSync(input, "utf8");
  const regressed = source.replace(
    'return "manual review"',
    'return "issue refund"',
  );
  assert.notEqual(regressed, source);
  writeFileSync(input, regressed);
  const fail = invoke();
  assert.equal(fail.status, 1, fail.stdout + fail.stderr);
  assert.ok(
    scores(fail).includes(
      "RefundQuality  failed: min_below_threshold: threshold 1, actual 0; regression for outside-window/exact (0d0094ad)",
    ),
    fail.stdout,
  );
  assert.match(fail.stdout, /1 suite, 2 cases, 1 regressed\. 0 model calls\./);
  console.log(
    "baseline exit 0\n" + scores(pass) + "\nregression exit 1\n" + scores(fail),
  );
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

test("inspect resolves named policy and memory declarations and reports absent memory as null", () => {
  const policy = { kind: "policy", name: "ReadOnly" };
  const memory = { kind: "memory", name: "Receipts" };
  const { agents } = inspect(
    {
      fileName: "agents.agent",
      declarations: [
        policy,
        memory,
        {
          kind: "agent",
          name: "Remembering",
          policy: "ReadOnly",
          memory: "Receipts",
        },
        { kind: "agent", name: "Stateless", policy: "ReadOnly" },
      ],
    },
    "",
  );
  assert.deepEqual(
    agents.map((agent) => agent.name),
    ["Remembering", "Stateless"],
  );
  assert.equal(agents[0].policy, policy);
  assert.equal(agents[0].memory, memory);
  assert.equal(agents[1].policy, policy);
  assert.equal(agents[1].memory, null);
});
