import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { lower } from "../src/lower.mjs";

test("the documented .agent examples lower to VibeLang without diagnostics", () => {
  const examples = readdirSync("examples").filter(name => name.endsWith(".agent"));
  const guide = readFileSync("README.md", "utf8");
  for (const file of ["code-review-team.agent", "support-desk.agent", "triage-router.agent"]) {
    assert.ok(guide.includes(file), "missing README example " + file);
    assert.ok(examples.includes(file), "missing example file " + file);
  }
  for (const name of examples) {
    const fileName = "examples/" + name;
    const source = readFileSync(fileName, "utf8");
    const result = lower({ fileName, source });
    assert.deepEqual(result.diagnostics, [], fileName);
    assert.ok(result.code.trim(), fileName);
    assert.notEqual(result.code, source, fileName);
  }
});

test("Docs: A memory bank cannot exceed 65,536 bytes. The compiler reports `AG1002`.", () => {
  const fileName = "test/fixtures/bad-bank.agent";
  const source = readFileSync(fileName, "utf8");
  const { diagnostics } = lower({ fileName, source });
  assert.ok(diagnostics.some(d => d.code === "AG1002" && d.line === 1),
    JSON.stringify(diagnostics));
});
