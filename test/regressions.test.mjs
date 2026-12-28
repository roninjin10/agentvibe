import test from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { analyze } from "../src/lower.mjs";
import { compile as compileProject } from "../src/project.mjs";
import { inspect } from "../src/inspect.mjs";

const compile = (source) => analyze({ fileName: "check.agent", source });
const codes = (source) => compile(source).diagnostics.map((d) => d.code);

test("helpers can import .agent modules through check and build", async (t) => {
  mkdirSync(".agentvibe", { recursive: true });
  const dir = mkdtempSync(".agentvibe/helpers-");
  const built = path.join(".agentvibe/build", dir);
  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
    rmSync(built, { recursive: true, force: true });
  });
  const files = {
    "child.agent": "export const total = 21\n",
    "lazy.agent": "export const value = 42\n",
    "host.ts":
      'import { total } from "./child.agent";\nexport const doubled: number = total * 2;\nexport const label = "./child.agent";\n',
    "relay.vibe":
      'import { total } from "./child.agent"\nexport const relayed = total\n',
    "entry.agent":
      'import { doubled } from "./host.ts"\nimport { relayed } from "./relay.vibe"\nexport const answer = doubled + relayed\nexport const load = () => import(`./lazy.agent`)\n',
  };
  for (const [name, source] of Object.entries(files))
    writeFileSync(path.join(dir, name), source);
  for (const command of ["check", "build"]) {
    assert.equal(compileProject(command, [path.join(dir, "entry.agent")]), 0);
  }
  const entry = pathToFileURL(path.resolve(built, "entry.js"));
  const module = await import(entry.href);
  assert.equal(module.answer, 63);
  assert.equal((await module.load()).value, 42);
  const host = await import(new URL("./host.js", entry).href);
  assert.equal(host.label, "./child.agent");
});

test("rebuilding one entry retires its removed eval only after success", (t) => {
  mkdirSync(".agentvibe", { recursive: true });
  const dir = mkdtempSync(".agentvibe/rebuild-");
  const built = path.join(".agentvibe/build", dir);
  t.after(() => {
    for (const folder of [dir, built, path.join(".agentvibe/suites", dir)])
      rmSync(folder, { recursive: true, force: true });
  });
  const entry = path.join(dir, "entry.agent");
  const other = path.join(dir, "other.agent");
  const source = "export effect function echo(n: number) { return n }";
  const suite = `
eval Quality for echo {
  cases [{ name: "echo", input: [1], expected: 1 }]
  scorers [Experimental.Scorer.exact]
  gate { min 1 }
}`;
  for (const file of [entry, other]) writeFileSync(file, source + suite);
  writeFileSync(path.join(dir, "entry.eval.baseline.json"), "{}");
  assert.equal(compileProject("build", [entry, other]), 0);
  const companion = path.join(built, "entry.eval");
  const outputs = [".vibe", ".d.vibe.ts", ".js", ".d.ts", ".baseline.json"];
  for (const suffix of outputs) assert.ok(existsSync(companion + suffix), suffix);

  writeFileSync(entry, "agent Broken {");
  assert.throws(() => compileProject("build", [entry]), /AG1000/);
  assert.ok(existsSync(companion + ".js"));

  writeFileSync(entry, source);
  assert.equal(compileProject("build", [entry]), 0);
  for (const suffix of outputs)
    assert.equal(existsSync(companion + suffix), false, suffix);
  assert.ok(existsSync(path.join(built, "other.eval.js")));
  assert.ok(existsSync(path.join(dir, "entry.eval.baseline.json")));
});

test("escalation counts comma-separated fallback slots toward maxRounds", () => {
  const team = (rounds, accept) =>
    compile(`team T pattern escalation {
      maxRounds ${rounds}; rungs [a]; accept ${accept}, fallback: b
    }`);
  const invalid = team(1, "() => false");
  assert.deepEqual(invalid.diagnostics.map((d) => d.code), ["AG1004"]);
  assert.equal(invalid.code, "");
  assert.deepEqual(invalid.segments, []);
  const valid = team(2, "adapt<string, Route>(check)");
  assert.deepEqual(valid.diagnostics, []);
  assert.deepEqual(valid.declarations[0].slots, {
    rungs: "[a]",
    accept: "adapt<string, Route>(check)",
    fallback: "b",
  });
});

test("a typed team takes exactly one input, including complex types", () => {
  const team = (inputs) =>
    codes(`team T(${inputs}) pattern escalation { maxRounds 1, rungs [a] }`);
  for (const inputs of ["x: string, y: number", "x:", "x: A, y: B, z: C"])
    assert.deepEqual(team(inputs), ["AG1004"], inputs);
  for (const type of ["Map<string, Box<A, B>>", "[A, B]", "(a: A, b: B) => C"])
    assert.deepEqual(team("x: " + type), [], type);
});

test("named and inline memory banks both require one literal", () => {
  const agent = (memory) =>
    'agent A { model ["openai:primary"]; maxTurns 1; memory ' +
    memory +
    "; output Reply }";
  assert.deepEqual(
    codes('memory Notes { bank "agent-notes" + suffix; maxBytes 512 }'),
    ["AG1002"],
  );
  assert.deepEqual(codes(agent('"agent-notes" + suffix maxBytes 512')), [
    "AG1002",
  ]);
  assert.deepEqual(
    codes('memory Notes { bank "agent-notes"; maxBytes 512 }'),
    [],
  );
  assert.deepEqual(codes(agent('"agent-notes" maxBytes 512')), []);
});

test("type argument commas do not count as list items", () => {
  const rungs = (list) =>
    codes("team T pattern escalation { maxRounds 1; rungs " + list + " }");
  assert.deepEqual(rungs("[adapt<string, Route>(small)]"), []);
  assert.deepEqual(rungs("[adapt<string, Reply<A, B>>(small)]"), []);
  assert.deepEqual(rungs("[a < b, c > d]"), ["AG1004"]);
  assert.deepEqual(rungs("[adapt<string, Route>(small), large]"), ["AG1004"]);
  assert.deepEqual(
    codes(
      "team T pattern saga { maxRounds 1; steps [step<string, Route>(hold)] }",
    ),
    [],
  );
});

test("inspect links functions with return types and type parameters", () => {
  for (const signature of [
    "(x: string)",
    "(x: string): Route",
    "(x: string): { queue: string }",
    "<A extends string>(x: A)",
    "<A extends string, B>(x: A): Reply<A, B>",
  ]) {
    const source = [
      'agent Small { model ["openai:fixture"]; maxTurns 1; output Route }',
      "effect function small" + signature + " { return Small.run(x) }",
      "team T pattern escalation { maxRounds 1; rungs [small] }",
    ].join("\n");
    const result = compile(source);
    assert.deepEqual(result.diagnostics, []);
    assert.deepEqual(
      inspect(result, source).edges,
      [
        { from: "small", via: "uses", to: "Small" },
        { from: "T", via: "rungs", to: "small" },
      ],
      signature,
    );
  }
});

test("an untyped team does not capture a module binding named input", () => {
  const team = "team T pattern escalation { maxRounds 1; rungs [input] }";
  for (const binding of [
    "effect function input(prompt: string) { return prompt }",
    'import { input } from "./stages.ts"',
    "const { stage: input } = stages",
  ]) {
    const { code, diagnostics } = compile(binding + "\n" + team);
    assert.deepEqual(diagnostics, []);
    assert.match(code, /\(input_: string\) => .*Escalation\.run\(input_,/);
  }
  assert.match(compile(team).code, /\(input: string\) => /);
});

test("the documented Node version matches the package engine", () => {
  const documented = readFileSync("docs/language.md", "utf8").match(
    /ESM project with Node (\d+(?:\.\d+)*)/,
  )?.[1];
  const { engines } = JSON.parse(readFileSync("package.json", "utf8"));
  assert.equal(">=" + documented, engines.node);
});
