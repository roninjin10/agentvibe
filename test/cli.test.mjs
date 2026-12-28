import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { lower } from "agentvibe/lower";

function cli(status, ...args) {
  const result = spawnSync(process.execPath, ["bin/agentvibe.mjs", ...args], {
    encoding: "utf8",
  });
  assert.ifError(result.error);
  assert.equal(result.status, status, args.join(" ") + "\n" + result.stderr);
  assert.equal(status ? result.stdout : result.stderr, "");
  return status ? result.stderr : result.stdout;
}

test("lower prints the module and appends a companion only for eval suites", () => {
  const moduleCode = (fileName) =>
    lower({ fileName, source: readFileSync(fileName, "utf8") }).code;
  const router = "examples/triage-router.agent";
  assert.equal(cli(0, "lower", router), moduleCode(router));

  const desk = "examples/support-desk.agent";
  assert.equal(
    cli(0, "lower", desk).trimEnd(),
    moduleCode(desk) +
      "\n// examples/support-desk.eval.vibe\n" +
      'import { RefundQuality } from "./support-desk.vibe"\n' +
      "export default [RefundQuality]",
  );
});

test("inspect prints a JSON graph for the requested file", () => {
  const file = "examples/support-desk.agent";
  const graph = JSON.parse(cli(0, "inspect", file));
  assert.equal(graph.file, file);
  assert.deepEqual(
    graph.edges.filter((edge) => edge.via === "evaluates"),
    [{ from: "RefundQuality", via: "evaluates", to: "ticket" }],
  );
});

test("prompt prints the bundled skill verbatim", () => {
  assert.equal(cli(0, "prompt"), readFileSync("SKILL.md", "utf8"));
});

test("unknown commands and missing inputs send usage to stderr", () => {
  const usage = cli(0, "--help");
  assert.match(usage, /agentvibe lower\|inspect FILE\.agent/);
  assert.equal(cli(1, "insepct"), usage);
  assert.equal(cli(1, "lower"), usage);
  assert.equal(cli(1, "eval", "--update"), usage);
});

test("invalid source reports a located diagnostic without partial JSON", () => {
  assert.match(
    cli(1, "inspect", "test/fixtures/bad-bounds.agent"),
    /bad-bounds\.agent\(3,3\): error AG1001: .*maxTurns/,
  );
});
