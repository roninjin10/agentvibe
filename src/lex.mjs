import ts from "typescript";

// The TypeScript scanner owns string escapes, comments and template chunks.
// Collapse a whole template (including interpolations) into one expression token.
export function scan(source) {
  const scanner = ts.createScanner(
    ts.ScriptTarget.Latest,
    true,
    ts.LanguageVariant.Standard,
    source,
  );
  const K = ts.SyntaxKind;
  const tokens = [];
  const groups = [];
  const starts = [0];
  for (const end of source.matchAll(/\r\n|[\n\r\u2028\u2029]/g))
    starts.push(end.index + end[0].length);
  function point(offset) {
    let lo = 0,
      hi = starts.length;
    while (lo + 1 < hi) {
      const middle = (lo + hi) >>> 1;
      if (starts[middle] <= offset) lo = middle;
      else hi = middle;
    }
    return { line: lo + 1, column: offset - starts[lo] + 1 };
  }
  // Use the host parser's regex spans even in ordinary control-flow statements.
  const regex = new Set();
  const moduleSpecifiers = new Set();
  const tree = ts.createSourceFile(
    "module.ts",
    source,
    ts.ScriptTarget.Latest,
    true,
  );
  function collect(node) {
    if (ts.isRegularExpressionLiteral(node)) regex.add(node.getStart(tree));
    let specifier;
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node))
      specifier = node.moduleSpecifier;
    else if (
      ts.isCallExpression(node) &&
      node.expression.kind === K.ImportKeyword
    )
      specifier = node.arguments[0];
    else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument))
      specifier = node.argument.literal;
    else if (ts.isExternalModuleReference(node)) specifier = node.expression;
    if (specifier && ts.isStringLiteralLike(specifier))
      moduleSpecifiers.add(specifier.getStart(tree));
    ts.forEachChild(node, collect);
  }
  collect(tree);
  function next() {
    let kind = scanner.scan();
    if (
      (kind === K.SlashToken || kind === K.SlashEqualsToken) &&
      regex.has(scanner.getTokenPos())
    )
      kind = scanner.reScanSlashToken();
    return kind;
  }
  function template() {
    let depth = 0;
    for (;;) {
      const kind = next();
      if (kind === K.EndOfFileToken) return;
      if (kind === K.TemplateHead) template();
      if (kind === K.OpenBraceToken) depth++;
      if (kind === K.CloseBraceToken) {
        if (depth > 0) depth--;
        else if (scanner.reScanTemplateToken(false) === K.TemplateTail) return;
      }
    }
  }
  for (let kind = next(); kind !== K.EndOfFileToken; kind = next()) {
    const start = scanner.getTokenPos();
    if (kind === K.TemplateHead) template();
    const end = scanner.getTextPos();
    const token = {
      text: source.slice(start, end),
      start,
      end,
      ...point(start),
      kind,
      index: tokens.length,
    };
    if (kind === K.StringLiteral) token.string = scanner.getTokenValue();
    tokens.push(token);
    if (["(", "{", "["].includes(token.text)) groups.push(token);
    const opener = { ")": "(", "}": "{", "]": "[" }[token.text];
    if (opener && groups.at(-1)?.text === opener) {
      const open = groups.pop();
      open.close = token.index;
    }
  }
  return { tokens, point, moduleSpecifiers };
}

// Apply non-overlapping, single-line replacements. Only original characters
// receive segments. Offsets/columns count UTF-16 code units like TypeScript.
export function project(source, edits, point) {
  let code = "",
    cursor = 0,
    line = 1,
    column = 1;
  const segments = [];
  function copy(end) {
    const original = source.slice(cursor, end);
    for (const match of original.matchAll(
      /\r\n|[\r\n\u2028\u2029]|[^\r\n\u2028\u2029]+/g,
    )) {
      const chunk = match[0];
      if (/^[\r\n\u2028\u2029]/.test(chunk)) {
        line++;
        column = 1;
      } else {
        segments.push({
          source: { ...point(cursor + match.index), length: chunk.length },
          lowered: { line, column, length: chunk.length },
        });
        column += chunk.length;
      }
    }
    code += original;
  }
  for (const edit of edits.sort((a, b) => a.start - b.start || a.end - b.end)) {
    if (edit.start < cursor) throw new Error("Overlapping lowering edits");
    copy(edit.start);
    code += edit.text;
    column += edit.text.length;
    cursor = edit.end;
  }
  copy(source.length);
  return { code, segments };
}
