import test from "node:test";
import assert from "node:assert/strict";
import { lower } from "agentvibe/lower";
import { rewriteImports } from "../src/lex.mjs";

// A module is a list of parts: a string is kept verbatim, a [before, after]
// pair is replaced. The expected output and positions come from the parts alone,
// so the oracle needs no TypeScript scanner or parser.
// Imports inside template interpolations are outside this test matrix.
const EXT = [".agent", ".vibe"];
const TAIL = [' import "./tail', EXT, '"; export const tail = "🌿";'];

// Return line:column for each UTF-16 unit, or null for a line terminator.
function walk(side, text) {
  const positions = [];
  for (let i = 0; i < text.length; i++) {
    const breaks = "\r\n\u2028\u2029".includes(text[i]);
    positions.push(breaks ? null : `${side.line}:${side.column}`);
    if (!breaks) side.column++;
    else if (text[i] + text[i + 1] !== "\r\n") {
      side.line++;
      side.column = 1;
    }
  }
  side.code += text;
  return positions;
}

function check(label, parts) {
  const before = { code: "", line: 1, column: 1 };
  const after = { code: "", line: 1, column: 1 };
  const expected = [];
  for (const part of parts) {
    const kept = typeof part === "string";
    const from = walk(before, kept ? part : part[0]);
    const to = walk(after, kept ? part : part[1]);
    if (kept)
      from.forEach((position, i) => {
        if (position) expected.push(`${position} -> ${to[i]}`);
      });
  }

  const { code, segments } = rewriteImports(before.code);
  const replay = [
    label,
    `replay:   rewriteImports(${JSON.stringify(before.code)})`,
    `expected: ${JSON.stringify(after.code)}`,
    `actual:   ${JSON.stringify(code)}`,
  ].join("\n");
  assert.equal(code, after.code, replay);
  const lowered = lower({ fileName: "module.agent", source: before.code });
  assert.deepEqual(lowered.diagnostics, [], replay);
  assert.equal(lowered.code, after.code, replay);
  assert.deepEqual(lowered.segments, segments, replay);

  const actual = segments.flatMap(({ source: s, lowered: l }) => {
    assert.equal(s.length, l.length, replay);
    return Array.from(
      { length: s.length },
      (_, i) => `${s.line}:${s.column + i} -> ${l.line}:${l.column + i}`,
    );
  });
  const wrong = expected.findIndex((pair, i) => pair !== actual[i]);
  assert.equal(
    wrong,
    -1,
    `${replay}\nmapping: expected ${expected[wrong]}, got ${actual[wrong]}`,
  );
  assert.equal(actual.length, expected.length, replay);
}

// In each form, @ is the specifier and ~ is trivia.
const forms = [
  "import~@;",
  "import~d~from~@;",
  "import~{ a, type B as C }~from~@;",
  "import * as~ns~from~@;",
  "import type~{ T }~from~@;",
  'import~d~from~@~with~{ type: "./no.agent" };',
  "import d~=~require(~@~);",
  "export *~from~@;",
  "export * as~ns~from~@;",
  "export~{ a }~from~@;",
  "const p = import(~@~);",
  'const q = import(~@,~{ with: { type: "./no.agent" } });',
  "type T = import(~@~).T;",
  "type U = typeof import(~@~);",
];

const trivia = {
  space: " ",
  "block comment": '/* from "./no.agent" 🌱 */',
  "line comment, CRLF": '// import "./no.agent"\r\n',
  "LF and U+2028": "\n\u2028",
  "comment spanning U+2029": "/* é\u2029𝒵 */",
};

const specifiers = {
  plain: ['"./child', EXT, '"'],
  "single quotes and Unicode": ["'../😀/é", EXT, "'"],
  "escaped prefix": [String.raw`"\x2e/\u{1f331}`, EXT, '"'],
  "only the last extension": ['"./a.agent/b', EXT, '"'],
  "escaped extension": [
    [String.raw`'./say"\u2028.\u0061gent'`, String.raw`"./say\"\u2028.vibe"`],
  ],
  "extension across three lines": [
    ['"./a\\', '"\\'],
    "\r",
    [".ag\\", "\\"],
    "\u2028",
    ['ent"', './a.vibe"'],
  ],
  "other extension": ['"./child.ts"'],
  "inner extension": ['"./child.agent.ts"'],
  query: ['"./child.agent?raw"'],
  "different case": ['"./child.AGENT"'],
  "bare package": ['"pkg/child.agent"'],
};

for (const [name, specifier] of Object.entries(specifiers))
  test(`every module form handles its specifier: ${name}`, () => {
    for (const form of forms)
      for (const [gap, text] of Object.entries(trivia)) {
        const parts = form
          .split(/([~@])/)
          .flatMap((p) => (p === "@" ? specifier : p === "~" ? [text] : [p]));
        check(`${form} | ${gap} | ${name}`, ["/* 🌱 */ ", ...parts, ...TAIL]);
      }
  });

test("only static relative templates become quoted module paths", () => {
  check("static template", [
    "const load = () => import(",
    ["`./child.agent`", '"./child.vibe"'],
    "); const pkg = import(`pkg/child.agent`);",
    "const dynamic = import(`./${name}.agent`);",
    ...TAIL,
  ]);
});

test("import lookalikes stay intact beside a rewritten import", () => {
  for (const decoy of [
    'require("./no.agent");',
    'new URL("./no.agent", import.meta.url);',
    'const table = { "./no.agent": 1, from: "./no.agent" };',
    "const text = 'import \"./no.agent\"';",
    'const quote = `import "./no.agent" ${"}"} from "./no.agent"`;',
    String.raw`if (ready) /["'/]import ".\/no.agent"/.test(text);`,
    'const ratio = 4 / 2; // import("./no.agent")\n',
  ])
    check(decoy, [decoy, ...TAIL]);
});
