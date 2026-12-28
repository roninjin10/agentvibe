import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { hash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { ts } from "./typescript.cjs";
import { analyze } from "./lower.mjs";
import { isAgentImport, isRelative, rewriteImports } from "./lex.mjs";

const cli = path.join(
  path.dirname(fileURLToPath(import.meta.resolve("vibelang/package.json"))),
  "bin/vibelang",
);
const root = process.cwd();
const read = (file) => readFileSync(file, "utf8");
function write(file, data) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, data);
}
function local(file) {
  const relative = path.relative(root, file);
  if (relative.startsWith(".." + path.sep) || relative === "..")
    throw new Error("Input must be inside the project directory: " + file);
  return relative;
}
export function moduleAt(file) {
  if (!file.endsWith(".agent"))
    throw new Error("Expected .agent source: " + file);
  return analyze({ fileName: file, source: read(file) });
}
export function companion(file, result) {
  const suites = result.declarations
    .filter((d) => d.kind === "eval")
    .map((d) => d.name);
  if (!suites.length) return "";
  return (
    "import { " +
    suites.join(", ") +
    " } from " +
    JSON.stringify("./" + path.basename(file, ".agent") + ".vibe") +
    "\nexport default [" +
    suites.join(", ") +
    "]\n"
  );
}
export function errors(result) {
  return result.diagnostics
    .map(
      (d) =>
        result.fileName +
        "(" +
        d.line +
        "," +
        d.column +
        "): error " +
        d.code +
        ": " +
        d.message,
    )
    .join("\n");
}
function relativeSource(parent, spec) {
  if (!isRelative(spec)) return;
  const base = path.resolve(path.dirname(parent), spec);
  const candidates = [base];
  if (base.endsWith(".js"))
    candidates.push(base.slice(0, -3) + ".ts", base.slice(0, -3) + ".vibe");
  if (!path.extname(base))
    for (const ext of [".ts", ".vibe", ".js", "/index.ts", "/index.js"])
      candidates.push(base + ext);
  return candidates.find((p) => existsSync(p) && statSync(p).isFile());
}

// A build may cover just one entry in a shared destination. Remember only
// its generated suite files and leave replacements from other builds alone.
function trackCompanion(cache, file, src, out, hasSuite) {
  const name = local(file);
  const manifest = path.join(cache, "suites", name + ".json");
  if (!hasSuite && !existsSync(manifest)) return;
  const previous = existsSync(manifest) ? JSON.parse(read(manifest)) : {};
  const current = {};
  const stem = name.slice(0, -6) + ".eval";
  for (const [dir, suffixes] of [
    [src, [".vibe", ".d.vibe.ts", ".baseline.json"]],
    [out, [".js", ".js.map", ".d.ts", ".d.ts.map"]],
  ]) {
    for (const suffix of suffixes) {
      const staged = path.join(dir, stem + suffix);
      const built = path.join(cache, "build", stem + suffix);
      if (existsSync(staged)) {
        if (hasSuite) current[suffix] = hash("sha256", read(staged));
      } else if (
        previous[suffix] &&
        existsSync(built) &&
        hash("sha256", read(built)) === previous[suffix]
      ) {
        rmSync(built);
      }
    }
  }
  if (hasSuite) write(manifest, JSON.stringify(current));
  else rmSync(manifest);
}

export function compile(command, files, update = false) {
  const cache = path.join(root, ".agentvibe");
  mkdirSync(cache, { recursive: true });
  const work = mkdtempSync(path.join(cache, "work-")),
    src = path.join(work, "src"),
    out = path.join(work, "dist");
  const visited = new Set(),
    mappings = new Map(),
    suites = [],
    entryFiles = new Set(files.map((f) => path.resolve(f)));
  const occupied = new Map(),
    roots = [],
    diagnostics = [];
  function reserve(target, from) {
    if (occupied.has(target) && occupied.get(target) !== from)
      throw new Error("Two inputs project to " + local(target));
    occupied.set(target, from);
  }
  function stage(file) {
    if (visited.has(file)) return;
    visited.add(file);
    const name = local(file),
      target = path.join(src, name.replace(/\.agent$/, ".vibe"));
    reserve(target, file);
    let code = read(file),
      imports;
    if (file.endsWith(".agent")) {
      const result = analyze({ source: code, fileName: name });
      if (result.diagnostics.length) {
        diagnostics.push(errors(result));
        return;
      }
      mappings.set(target, result);
      code = result.code;
      imports = result.imports;
      const body = companion(file, result);
      if (body && entryFiles.has(file)) {
        const suite = target.replace(/\.vibe$/, ".eval.vibe");
        const baseline = file.replace(/\.agent$/, ".eval.baseline.json");
        const stagedBaseline = suite.replace(/\.vibe$/, ".baseline.json");
        reserve(suite, file + "#eval");
        write(suite, body);
        roots.push(suite);
        if (existsSync(baseline)) cpSync(baseline, stagedBaseline);
        const recording = baseline.replace(
          /\.baseline\.json$/,
          ".recording.json",
        );
        if (existsSync(recording))
          cpSync(
            recording,
            stagedBaseline.replace(/\.baseline\.json$/, ".recording.json"),
          );
        suites.push({ file, suite, baseline, stagedBaseline });
      }
    } else {
      imports = ts.preProcessFile(code).importedFiles.map((i) => i.fileName);
      if (imports.some(isAgentImport)) {
        const result = rewriteImports(code);
        mappings.set(target, { ...result, fileName: name });
        code = result.code;
      }
    }
    write(target, code);
    if (entryFiles.has(file)) roots.push(target);
    for (const spec of imports) {
      const child = relativeSource(file, spec);
      if (child) stage(child);
    }
  }
  function native(args, cwd) {
    const r = spawnSync(cli, args, {
      cwd,
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
    });
    if (r.error) throw r.error;
    let output = r.stdout + r.stderr;
    output = output.replace(
      /^(.*)\((\d+),(\d+)\):/gm,
      (match, file, line, column) => {
        const item = mappings.get(path.resolve(cwd, file));
        if (!item) return match;
        const segment = item.segments.find(
          (s) =>
            s.lowered.line === +line &&
            +column >= s.lowered.column &&
            +column < s.lowered.column + s.lowered.length,
        );
        const col = segment
          ? segment.source.column + (+column - segment.lowered.column)
          : 1;
        return item.fileName + "(" + line + "," + col + "):";
      },
    );
    if (output) process.stdout.write(output);
    return r.status ?? 2;
  }
  try {
    for (const file of entryFiles) stage(file);
    if (diagnostics.length) throw new Error(diagnostics.join("\n"));
    const base = path.join(root, "tsconfig.json");
    const config = {
      ...(existsSync(base) ? { extends: base } : {}),
      compilerOptions: {
        module: "NodeNext",
        moduleResolution: "NodeNext",
        target: "ES2022",
        strict: true,
        skipLibCheck: true,
        noEmit: false,
        noEmitOnError: true,
        declaration: true,
        rewriteRelativeImportExtensions: true,
        rootDir: src,
        outDir: out,
      },
      vibe: { experimental: ["builtins"] },
      include: [],
      files: roots,
    };
    write(path.join(src, "tsconfig.json"), JSON.stringify(config));
    const status = native(
      [
        "--pretty",
        "false",
        "-p",
        ".",
        ...(command === "build" ? [] : ["--noEmit"]),
      ],
      src,
    );
    if (status) return status;
    if (command === "build") {
      const destination = path.join(cache, "build");
      const sidecars = [...occupied.keys()]
        .filter((f) => f.endsWith(".vibe"))
        .map((f) => f.slice(0, -5) + ".d.vibe.ts");
      for (const file of [
        ...occupied.keys(),
        ...sidecars,
        ...suites.map((s) => s.stagedBaseline),
      ]) {
        if (existsSync(file))
          write(path.join(destination, path.relative(src, file)), read(file));
      }
      cpSync(out, destination, { recursive: true });
      const suiteFiles = new Set(suites.map((s) => s.file));
      for (const file of entryFiles)
        if (file.endsWith(".agent"))
          trackCompanion(cache, file, src, out, suiteFiles.has(file));
      console.log(path.relative(root, destination));
    }
    if (command === "eval") {
      if (!suites.length) throw new Error("No eval suite in requested files");
      for (const { baseline } of suites)
        if (!update && !existsSync(baseline))
          throw new Error(
            "Missing committed baseline " +
              local(baseline) +
              "; initialize with eval --update",
          );
      const status = native(
        [
          "eval",
          ...(update ? ["--update"] : []),
          ...suites.map((s) => path.relative(src, s.suite)),
        ],
        src,
      );
      if (status) return status;
      if (update)
        for (const { baseline, stagedBaseline } of suites)
          cpSync(stagedBaseline, baseline);
    }
    return 0;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
