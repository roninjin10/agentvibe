import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { lower } from "agentvibe/lower";

const read = (path) => readFileSync(path, "utf8");
const compile = (source) => lower({ fileName: "check.agent", source });

test("all example mappings point at identical UTF-16 source spans", () => {
  for (const name of readdirSync("examples").filter((s) =>
    s.endsWith(".agent"),
  )) {
    const source = read("examples/" + name),
      result = compile(source);
    assert.deepEqual(result.diagnostics, []);
    const before = source.split("\n"),
      after = result.code.split("\n");
    assert.equal(before.length, after.length);
    for (const { source: s, lowered: l } of result.segments) {
      assert.equal(s.line, l.line);
      assert.equal(
        before[s.line - 1].slice(s.column - 1, s.column - 1 + s.length),
        after[l.line - 1].slice(l.column - 1, l.column - 1 + l.length),
      );
    }
  }
});

test("ordinary Vibe is an identity projection, including declaration lookalikes", () => {
  const source = [
    "const agent = 3; const team = { policy: agent };",
    "const memory = /[{}]/g; /*",
    "agent InComment {",
    "*/",
    "const text = `start ${team.policy}",
    "agent InTemplate {",
    "`;",
    "function toolkit(policy: string) { return policy }",
    "schema Answer { value: string }",
    'export effect function greet() { return "🌱" }',
  ].join("\r\n");
  assert.deepEqual(compile(source).diagnostics, []);
  assert.equal(compile(source).code, source);
});

test("policy diagnostics retain their source location and emit no code", () => {
  for (const [fixture, expected] of Object.entries({
    bounds: [
      ["AG1001", 1],
      ["AG1001", 3],
    ],
    bank: [["AG1002", 1]],
    seat: [["AG1003", 2]],
    team: [["AG1004", 1]],
    tool: [
      ["AG1005", 2],
      ["AG1005", 3],
    ],
    eval: [
      ["AG1006", 2],
      ["AG1006", 1],
    ],
  })) {
    const result = compile(read("test/fixtures/bad-" + fixture + ".agent"));
    assert.equal(result.code, "");
    for (const [code, line] of expected)
      assert.ok(
        result.diagnostics.some((d) => d.code === code && d.line === line),
        JSON.stringify(result.diagnostics),
      );
  }
});

test("native Vibe reports a type error at the copied source expression", () => {
  const file = "test/fixtures/bad-type.agent";
  const result = spawnSync(
    process.execPath,
    ["bin/agentvibe.mjs", "check", file],
    { encoding: "utf8" },
  );
  assert.notEqual(result.status, 0);
  assert.match(result.stdout, /bad-type\.agent\(4,\d+\): error TS1360/);
});

test("a ladder cannot smuggle additional rungs past its declared bound", () => {
  for (const stages of ["[a,b]", "[...others]"]) {
    const result = compile(
      "team T pattern escalation { maxRounds 1; rungs " + stages + " }",
    );
    assert.equal(result.diagnostics[0]?.code, "AG1004");
  }
});

test("typed teams and user bindings keep their meaning after projection", () => {
  const source =
    'const model=Schema.String\nagent A {model ["openai:primary"];maxTurns 1;output model}\nteam T(ticket: {order:number}) pattern escalation {maxRounds 1;rungs [useTicket]}';
  const result = compile(source);
  assert.deepEqual(result.diagnostics, []);
  assert.ok(
    result.code.includes("(ticket: {order:number})") &&
      result.code.includes("Escalation.run(ticket,"),
  );
});

test("only module specifiers are rewritten, including escaped physical lines", () => {
  const ordinary =
    'const from = "base"; const value = from\n"./unchanged.agent";\nconst x = some.import("./ordinary.agent")';
  assert.equal(compile(ordinary).code, ordinary);
  const source =
    'import { x } from "./child.ag\\\r\n\\u0065nt"\r\nexport const n = x\u2028';
  const result = compile(source);
  assert.deepEqual(result.diagnostics, []);
  assert.ok(result.code.includes("child.vibe"));
  assert.equal(result.code.split("\r\n").length, source.split("\r\n").length);
  const last = result.segments.at(-1);
  assert.equal(last.lowered.line, 3);
  assert.equal(last.source.line, 3);
});
