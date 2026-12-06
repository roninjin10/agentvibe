#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { compile, moduleAt, companion, errors } from "../src/project.mjs";

import { inspect } from "../src/inspect.mjs";

const [command, ...args] = process.argv.slice(2);
const help =
  "agentvibe lower|inspect FILE.agent\nagentvibe check|build|eval [--update (eval only)] FILE.agent...\nagentvibe prompt";
try {
  if (command === "help" || command === "--help" || !command) console.log(help);
  else if (command === "prompt")
    process.stdout.write(readFileSync(new URL("../SKILL.md", import.meta.url)));
  else if (["check", "build", "eval"].includes(command)) {
    const update = command === "eval" && args[0] === "--update";
    const files = update ? args.slice(1) : args;
    if (!files.length) throw new Error(help);
    process.exitCode = compile(command, files, update);
  } else if (["lower", "inspect"].includes(command) && args.length === 1) {
    const result = moduleAt(args[0]);
    if (result.diagnostics.length) throw new Error(errors(result));
    if (command === "inspect")
      console.log(
        JSON.stringify(inspect(result, readFileSync(args[0], "utf8")), null, 2),
      );
    else {
      process.stdout.write(result.code);
      const suite = companion(args[0], result);
      if (suite)
        console.log(
          "\n// " + args[0].replace(/\.agent$/, ".eval.vibe") + "\n" + suite,
        );
    }
  } else throw new Error(help);
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
}
