import assert from "node:assert/strict";
import test from "node:test";
import { lower } from "agentvibe/lower";

const fileName = "shared.agent";
const lines = ['export const label = "東京 💬";', "export const n = label.length;"];

test("multiline text keeps its UTF-16 source and output spans", () => {
  const source = lines.join("\n");
  const output = lower({ fileName, source });
  assert.equal(output.code, source);
  assert.deepEqual(output.diagnostics, []);
  assert.deepEqual(
    output.segments,
    lines.map((line, index) => {
      const span = { line: index + 1, column: 1, length: line.length };
      return { source: span, lowered: span };
    }),
  );
});

test("invalid syntax retains the dialect diagnostic and line", () => {
  const source = lines[0] + "\nagent Broken {";
  const output = lower({ fileName, source });
  assert.equal(output.diagnostics[0].code, "AG1000");
  assert.equal(output.diagnostics[0].line, 2);
  assert.ok(output.diagnostics[0].message);
  assert.equal(output.code, "");
  assert.deepEqual(output.segments, []);
});
