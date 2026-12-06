import ts from "typescript";
import { scan, project } from "./lex.mjs";

const forms = new Set([
  "agent",
  "toolkit",
  "memory",
  "secret",
  "policy",
  "team",
  "eval",
]);
const fields = {
  agent: "model system maxTurns memory policy tools secrets output",
  memory: "bank maxBytes",
  secret: "hosts methods",
  policy: "allow deny",
  eval: "cases scorers gate",
  gate: "min tolerance",
};
const patterns = {
  panel: ["Panel", "panelists moderator", "concurrency"],
  reviewLoop: ["ReviewLoop", "produce review revise", "stall"],
  debate: ["Debate", "proponent opponent judge", ""],
  escalation: ["Escalation", "rungs", "accept fallback"],
  saga: ["Saga", "steps", "onFailure"],
};
const identifier = (token) => token?.kind === ts.SyntaxKind.Identifier;
const bounded = (value, max) =>
  /^\d+$/.test(value) && +value >= 1 && +value <= max;
const seats = /^(anthropic|openai|cerebras|openrouter|vercel):\S+$/;
const bank = /^(flow|agent|user|global)-[^\s]+$/;
const isCap = (value) =>
  typeof value === "string" &&
  (value === "*" ||
    /^(?:\*|(?:fs:(?:read|write|\*)|net:(?:get|post|private|\*)|model:(?:call|\*)|memory:(?:read|write|\*)|proc:(?:spawn|\*)|jj:(?:status|diff|snapshot|restore|workspace-add|workspace-forget|root|revert|op-restore|\*))):.{0,4096}$/.test(
      value,
    ));
const words = (value) => value.split(" ").filter(Boolean);

export function analyze({ source, fileName }) {
  const { tokens: t, point, moduleSpecifiers } = scan(source);
  const separators = [],
    edits = [],
    diagnostics = [],
    declarations = [],
    references = [],
    imports = [];
  const names = new Map();
  const used = new Set(t.map((token) => token.text));
  function fresh(base) {
    while (used.has(base)) base += "_";
    used.add(base);
    return base;
  }
  const boundary = fresh("__agentvibeBoundary"),
    ceiling = fresh("__agentvibeCeiling");
  let importedRuntime = false;
  const replace = (token, text) =>
    edits.push({ start: token.start, end: token.end, text });
  const insert = (offset, text) =>
    edits.push({ start: offset, end: offset, text });
  const error = (token, code, message) =>
    diagnostics.push({ line: token.line, column: token.column, code, message });
  const raw = (a, b) => (a < b ? source.slice(t[a].start, t[b - 1].end) : "");
  function array(a, b) {
    if (t[a]?.text !== "[" || t[a].close !== b - 1) return null;
    const items = [];
    let start = a + 1;
    for (let i = start; i < b - 1; i++) {
      if (t[i].close !== undefined) i = t[i].close;
      else if (t[i].text === ",") {
        items.push([start, i]);
        start = i + 1;
      }
    }
    if (start < b - 1) items.push([start, b - 1]);
    return items;
  }
  function literals(a, b, kind) {
    const items = array(a, b);
    if (
      !items ||
      items.some(
        ([x, y]) =>
          y !== x + 1 ||
          (kind === "name" ? !identifier(t[x]) : t[x].string === undefined),
      )
    )
      return null;
    return items.map(([x]) => (kind === "name" ? t[x].text : t[x].string));
  }
  function parseFields(open, allowed, nested = false, boundsOnly = []) {
    const entries = new Map();
    const close = t[open].close;
    for (let i = open + 1; i < close; ) {
      const key = t[i++];
      if (key.text === ";" || key.text === ",") {
        replace(key, "");
        continue;
      }
      if (!allowed.includes(key.text))
        error(key, "AG1000", "Unknown field " + key.text);
      if (entries.has(key.text))
        error(key, "AG1000", "Duplicate field " + key.text);
      if (t[i]?.text === ":") i++;
      const a = i;
      while (i < close && t[i].text !== ";" && !(nested && t[i].text === ",")) {
        if (i > a && t[i].line > t[i - 1].line && allowed.includes(t[i].text))
          break;
        i = (t[i].close ?? i) + 1;
      }
      const b = i;
      if (a === b) error(key, "AG1000", "Missing value for " + key.text);
      const end = b > a ? t[b - 1].end : key.end;
      const separator =
        i < close && [";", ","].includes(t[i].text) ? t[i++] : undefined;
      entries.set(key.text, { key, a, b, end });
      if (separator) replace(separator, ",");
      else separators.push({ start: end, end, text: "," });
      if (boundsOnly.includes(key.text)) {
        replace(key, "...{}");
        if (t[key.index + 1]?.text === ":") replace(t[key.index + 1], "");
        for (let n = a; n < b; n++) replace(t[n], "");
      } else if (t[key.index + 1]?.text !== ":") insert(key.end, ":");
    }
    return entries;
  }
  function validatePolicy(open, record) {
    const entries = parseFields(open, words(fields.policy), true);
    if (!entries.has("allow"))
      error(
        t[open],
        "AG1000",
        "Declare a literal allow list, including [] for a closed policy",
      );
    for (const [key, { a, b }] of entries) {
      const list = literals(a, b);
      if (!list || !list.every(isCap))
        error(t[a], "AG1000", "Use literal capability patterns in " + key);
      record[key] = list;
    }
  }
  function reference(kind, name, token) {
    references.push({ kind, name, token });
  }
  function declaration(i, exported) {
    const head = t[i],
      kind = head.text,
      id = t[i + 1],
      name = id.text;
    const record = { kind, name, line: head.line };
    declarations.push(record);
    if (names.has(name)) error(id, "AG1000", "Duplicate declaration " + name);
    names.set(name, kind);
    const prefix = exported ? "" : "export ";
    if (kind === "toolkit") {
      replace(head, prefix + "const");
      return i + 2;
    }
    let open = i + 2,
      target,
      pattern,
      patternAt = i + 2,
      argument = "input";
    if (kind === "team" && t[patternAt]?.text === "(") {
      const end = t[patternAt].close;
      if (
        end === undefined ||
        !identifier(t[patternAt + 1]) ||
        t[patternAt + 2]?.text !== ":"
      ) {
        error(head, "AG1004", "Declare a single typed team input");
        return t.length;
      }
      argument = t[patternAt + 1].text;
      insert(t[patternAt].start, "= ");
      patternAt = end + 1;
    }
    if (kind === "eval" || kind === "team") {
      target = t[patternAt + 1].text;
      open = patternAt + 2;
    }
    if (t[open]?.close === undefined) {
      error(head, "AG1000", "Unclosed " + kind + " declaration");
      return t.length;
    }
    const close = t[open].close;
    record.endLine = t[close].line;
    if (kind === "team") {
      pattern = Object.hasOwn(patterns, target) ? patterns[target] : undefined;
      if (!pattern) {
        error(t[patternAt + 1], "AG1004", "Unknown team pattern " + target);
        return close;
      }
      record.pattern = target;
    }

    if (kind === "agent" && !importedRuntime) {
      // When the author wrote export, place imports before that modifier.
      insert(
        (exported ? t[i - 1] : head).start,
        "import { boundary as " +
          boundary +
          ", ceiling as " +
          ceiling +
          ' } from "agentvibe/runtime"; ',
      );
      importedRuntime = true;
    }
    replace(head, prefix + "const");
    if (kind === "policy") {
      replace(t[open], "= {");
      validatePolicy(open, record);
      replace(t[close], "} as const;");
      return close;
    }
    const allowed = pattern
      ? ["maxRounds", ...words(pattern[1]), ...words(pattern[2])]
      : words(fields[kind]);
    const boundsOnly =
      pattern && !["reviewLoop", "debate"].includes(target)
        ? ["maxRounds"]
        : [];
    const entries = parseFields(open, allowed, false, boundsOnly);
    const field = (key) => entries.get(key);
    const value = (key) => {
      const f = field(key);
      return f ? raw(f.a, f.b) : "";
    };
    const at = (key) => field(key)?.key ?? head;
    const values = (key, type) => {
      const f = field(key);
      return f ? literals(f.a, f.b, type) : null;
    };
    const requireField = (key, code) => {
      if (!value(key)) error(at(key), code, "Declare " + key + " in " + name);
    };
    if (kind === "memory") {
      record.bank = t[field("bank")?.a]?.string;
      record.maxBytes = Number(value("maxBytes"));
      if (!bank.test(record.bank ?? "") || !bounded(value("maxBytes"), 65536))
        error(
          head,
          "AG1002",
          "Declare a scoped bank and a maxBytes budget from 1 to 65536",
        );
      replace(t[open], "= {");
      replace(t[close], "} as const;");
    }
    if (kind === "secret") {
      record.hosts = values("hosts");
      record.methods = values("methods");
      if (
        !record.hosts?.length ||
        !record.hosts.every((h) => /^(?:[a-z0-9-]+\.)+[a-z0-9-]+$/.test(h)) ||
        !record.methods?.length ||
        !record.methods.every((m) =>
          ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"].includes(m),
        )
      )
        error(
          head,
          "AG1005",
          "Bind a secret to explicit HTTPS hosts and HTTP methods",
        );
      replace(t[open], "= { name: " + JSON.stringify(name) + ",");
      replace(t[close], "} as const;");
    }
    if (kind === "agent") {
      requireField("output", "AG1001");
      if (!bounded(value("maxTurns"), 100))
        error(
          at("maxTurns"),
          "AG1001",
          "Declare maxTurns as an integer from 1 to 100",
        );
      record.maxTurns = Number(value("maxTurns"));
      record.output = value("output");
      record.model = values("model");
      if (!record.model?.length || !record.model.every((s) => seats.test(s)))
        error(
          at("model"),
          "AG1003",
          "Declare a nonempty list of supported provider:modelId seats",
        );
      for (const [key, type] of [
        ["tools", "toolkit"],
        ["secrets", "secret"],
      ]) {
        record[key] = field(key) ? values(key, "name") : [];
        if (!record[key])
          error(at(key), "AG1005", "Use a list of declared " + type + " names");
        for (const ref of record[key] ?? []) reference(type, ref, at(key));
      }
      if (field("tools")) {
        const { a, b } = field("tools");
        if (record.tools?.length) {
          replace(t[a], "Experimental.Tools.merge(");
          replace(t[b - 1], ")");
        } else if (record.tools) {
          replace(t[a], "undefined");
          replace(t[b - 1], "");
        }
      }
      if (field("policy")) {
        const { a, b } = field("policy");
        if (t[a]?.text === "{" && t[a].close === b - 1) {
          record.policy = {};
          validatePolicy(a, record.policy);
        } else {
          record.policy = value("policy");
          reference("policy", record.policy, at("policy"));
        }
      } else record.policy = { allow: [], deny: [] };
      if (field("memory")) {
        const { a, b } = field("memory");
        if (identifier(t[a]) && b === a + 1) {
          record.memory = t[a].text;
          reference("memory", record.memory, at("memory"));
        } else {
          record.memory = {
            bank: t[a]?.string,
            maxBytes: Number(t[a + 2]?.text),
          };
          if (
            b !== a + 3 ||
            !bank.test(record.memory.bank ?? "") ||
            t[a + 1]?.text !== "maxBytes" ||
            !bounded(t[a + 2]?.text, 65536)
          )
            error(
              at("memory"),
              "AG1002",
              'Use memory "agent-name" maxBytes 1..65536 or a declared memory',
            );
          else {
            insert(t[a].start, "{bank: ");
            replace(t[a + 1], ", maxBytes:");
            insert(t[a + 2].end, "}");
          }
        }
      }
      for (const [key, type] of [
        ["system", "string"],
        ["output", "Schema.Top"],
      ]) {
        const slot = field(key);
        if (slot && slot.a < slot.b) {
          insert(t[slot.a].start, "(");
          insert(slot.end, ") satisfies " + type);
        }
      }
      const config = fresh("__agentvibeSpec");
      replace(
        t[open],
        "= (() => { const " +
          config +
          " = {" +
          (!field("policy") ? "policy: {allow: [], deny: []}," : ""),
      );
      const hydrate = field("memory")
        ? 'Effect.map(Experimental.Memory.recall({banks: [spec.memory.bank], query: prompt, maxBytes: spec.memory.maxBytes}), rows => prompt + "\\nKnown facts: " + rows.map(row => row.text).join("\\n"))'
        : "Effect.succeed(prompt)";
      const layer = record.secrets?.length
        ? "const egress = Experimental.Secrets.egress(spec.secrets); "
        : "";
      const e = layer ? "Effect.provide(egress), " : "";
      const s = layer ? "Stream.provide(egress), " : "";
      const suffix =
        "} as const; { const model = Experimental.Model.use(spec.model); const scope = " +
        boundary +
        "(spec.policy); const constrain = " +
        ceiling +
        "(spec.policy); " +
        layer +
        "const hydrate = (prompt: string) => " +
        hydrate +
        "; " +
        "const run = (question: string) => Effect.flatMap(hydrate(question), prompt => Experimental.Agent.run({...spec, prompt})).pipe(" +
        e +
        "Effect.provide(scope), Experimental.Capability.attenuate(spec.policy.allow)); " +
        "const stream = (question: string) => Stream.unwrap(Effect.map(hydrate(question), prompt => Experimental.Agent.stream({...spec, prompt}))).pipe(" +
        s +
        "Stream.provide(scope), constrain); " +
        "return {run, stream, model, live: (question: string) => Effect.provide(run(question), model)}; } })();";
      replace(t[close], suffix.replaceAll(/\bspec\b/g, config));
    }
    if (kind === "team") {
      record.maxRounds = Number(value("maxRounds"));
      record.slots = {};
      if (!bounded(value("maxRounds"), 100))
        error(
          at("maxRounds"),
          "AG1004",
          "Declare maxRounds as an integer from 1 to 100",
        );
      for (const key of words(pattern[1])) requireField(key, "AG1004");
      for (const [key] of entries)
        if (key !== "maxRounds") record.slots[key] = value(key);
      if (target === "escalation" || target === "saga") {
        const key = target === "saga" ? "steps" : "rungs",
          f = field(key),
          items = f && array(f.a, f.b);
        if (
          !items?.length ||
          items.some(([a, b]) => a === b || t[a].text === "...") ||
          items.length + Number(entries.has("fallback")) > record.maxRounds
        )
          error(
            at(key),
            "AG1004",
            "The literal " + key + " and fallback must fit maxRounds",
          );
      }
      replace(
        t[patternAt],
        (patternAt === i + 2 ? "= (input: string)" : "") +
          " => Experimental.Patterns." +
          pattern[0] +
          ".run(" +
          argument +
          ",",
      );
      replace(t[patternAt + 1], "");
      const rounds = field("maxRounds");
      if (rounds && target === "debate") replace(rounds.key, "rounds");

      replace(t[close], "});");
    }
    if (kind === "eval") {
      record.target = target;
      replace(
        t[i + 2],
        "= Experimental.Eval.suite(" + JSON.stringify(name) + ", { target:",
      );
      replace(t[open], ",");
      replace(t[close], "});");
      const f = field("cases"),
        cases = f && array(f.a, f.b);
      if (
        !cases?.length ||
        cases.some(([a, b]) => a === b || t[a].text === "...")
      )
        error(
          at("cases"),
          "AG1006",
          "Declare a nonempty literal list of cases",
        );
      const sc = field("scorers");
      if (!sc || !array(sc.a, sc.b)?.length)
        error(at("scorers"), "AG1006", "Declare a nonempty scorer list");
      const gate = field("gate");
      const g =
        gate && t[gate.a]?.text === "{" && t[gate.a].close === gate.b - 1
          ? parseFields(gate.a, words(fields.gate), true)
          : new Map();
      for (const key of ["min", "tolerance"]) {
        if (key === "tolerance" && !g.has(key)) continue;
        const item = g.get(key),
          number = item && raw(item.a, item.b);
        if (!number || !/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(number) || +number > 1)
          error(
            at("gate"),
            "AG1006",
            "Declare gate " + key + " as a number from 0 to 1",
          );
      }
    }
    return close;
  }
  for (const token of t) {
    if (!moduleSpecifiers.has(token.start) || token.string === undefined)
      continue;
    imports.push(token.string);
    if (!token.string.endsWith(".agent")) continue;
    if (token.text.slice(0, -1).endsWith(".agent")) {
      edits.push({ start: token.end - 7, end: token.end - 1, text: ".vibe" });
      continue;
    }
    // Escaped extensions can straddle a physical line. Leave each original
    // line ending in place and put the decoded path on the final string line.
    const quoted = JSON.stringify(token.string.slice(0, -6) + ".vibe")
      .replaceAll("\u2028", "\\u2028")
      .replaceAll("\u2029", "\\u2029");
    const parts = [...token.text.matchAll(/[^\r\n\u2028\u2029]+/g)];
    for (const [index, part] of parts.entries()) {
      const text =
        parts.length === 1
          ? quoted
          : index === 0
            ? '"\\'
            : index === parts.length - 1
              ? quoted.slice(1)
              : "\\";
      const start = token.start + part.index;
      edits.push({ start, end: start + part[0].length, text });
    }
  }
  for (let i = 0; i < t.length; i++) {
    const token = t[i],
      prev = t[i - 1];
    const exported = prev?.text === "export";
    const start = exported ? t[i - 2] : prev;
    const position =
      !start || start.line < token.line || [";", "}"].includes(start.text);
    if (
      position &&
      forms.has(token.text) &&
      identifier(t[i + 1]) &&
      t[i + 1].line === token.line
    ) {
      const startSig =
        token.text === "team" && t[i + 2]?.text === "("
          ? (t[i + 2].close ?? i + 1) + 1
          : i + 2;
      const sig = t[startSig]?.text;
      const header =
        token.text === "toolkit"
          ? sig === "="
          : token.text === "team" || token.text === "eval"
            ? sig === (token.text === "team" ? "pattern" : "for") &&
              t[startSig + 2]?.text === "{"
            : sig === "{";
      if (header) {
        i = declaration(i, exported);
        continue;
      }
    }
    if (token.close !== undefined) i = token.close;
  }
  for (const { kind, name, token } of references)
    if (names.get(name) !== kind)
      error(
        token,
        kind === "memory" ? "AG1002" : "AG1005",
        "Unknown " + kind + " " + name,
      );
  const output = diagnostics.length
    ? { code: "", segments: [] }
    : project(source, [...edits, ...separators], point);
  return { ...output, diagnostics, declarations, imports, fileName };
}

export function lower(input) {
  const { code, diagnostics, segments } = analyze(input);
  return { code, diagnostics, segments };
}
