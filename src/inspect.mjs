import { scan } from "./lex.mjs";

// Describe syntactic links. Keep the slot expression visible when its callee
// is computed or comes from an external module.
export function inspect(result, source) {
  const declarations = result.declarations;
  const lookup = new Map(declarations.map((d) => [d.name, d]));
  const { tokens } = scan(source);
  const functions = new Map();
  for (const token of tokens) {
    if (token.text !== "function") continue;
    const name = tokens[token.index + 1],
      params = tokens[token.index + 2];
    if (params?.text !== "(" || params.close === undefined) continue;
    const body = tokens[params.close + 1];
    if (body?.text === "{" && body.close !== undefined)
      functions.set(name.text, tokens.slice(body.index + 1, body.close));
  }
  const edges = [];
  function link(from, via, to) {
    if (!edges.some((e) => e.from === from && e.via === via && e.to === to))
      edges.push({ from, via, to });
  }
  function references(from, via, tokens) {
    for (const { text } of tokens)
      if (text !== from && (functions.has(text) || lookup.has(text)))
        link(from, via, text);
  }
  for (const [name, body] of functions) references(name, "uses", body);
  for (const node of declarations) {
    for (const [slot, expression] of Object.entries(node.slots ?? {}))
      references(node.name, slot, scan(expression).tokens);
    if (node.target) link(node.name, "evaluates", node.target);
    for (const member of [...(node.tools ?? []), ...(node.secrets ?? [])])
      link(node.name, "uses", member);
  }
  const resolve = (value) =>
    typeof value === "string" ? lookup.get(value) : value;
  const agents = declarations
    .filter((d) => d.kind === "agent")
    .map((agent) => ({
      name: agent.name,
      model: agent.model,
      maxTurns: agent.maxTurns,
      output: agent.output,
      tools: agent.tools,
      secrets: agent.secrets,
      policy: resolve(agent.policy),
      memory: resolve(agent.memory) ?? null,
    }));
  return {
    file: result.fileName,
    agents,
    teams: declarations.filter((d) => d.kind === "team"),
    declarations,
    edges,
  };
}
