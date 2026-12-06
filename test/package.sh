#!/usr/bin/env bash
set -euo pipefail
project=$PWD
consumer=$(mktemp -d)
trap 'rm -rf "$consumer"' EXIT
npm pack --silent --pack-destination "$consumer"
cd "$consumer"
# Reuse the verified transitive resolutions so npm ci needs no registry metadata.
node --input-type=module - "$project" <<'JS'
import { readFileSync, writeFileSync, readdirSync } from "node:fs"
import { createHash } from "node:crypto"
const lock = JSON.parse(readFileSync(process.argv[2]+"/package-lock.json"))
const pkg = JSON.parse(readFileSync(process.argv[2]+"/package.json"))
const tar = readdirSync(".").find(name=>name.endsWith(".tgz"))
const manifest = {name:"consumer",version:"1.0.0",private:true,type:"module",dependencies:{agentvibe:"file:"+tar},overrides:pkg.overrides}
lock.name=manifest.name
lock.version=manifest.version
lock.packages[""]={name:manifest.name,version:manifest.version,dependencies:manifest.dependencies}
lock.packages["node_modules/agentvibe"]={
  version:pkg.version,resolved:"file:"+tar,integrity:"sha512-"+createHash("sha512").update(readFileSync(tar)).digest("base64"),
  dependencies:pkg.dependencies,bin:pkg.bin,engines:pkg.engines
}
writeFileSync("package.json",JSON.stringify(manifest))
writeFileSync("package-lock.json",JSON.stringify(lock))
JS
npm ci --offline --no-audit --no-fund
mkdir src
cat >src/stages.agent <<'AGENT'
export schema Ticket { amount: number }
export effect function total(ticket: Ticket) { return ticket.amount }
AGENT
cat >src/entry.agent <<'AGENT'
import { Ticket, total } from "./stages.agent"
team Bill(ticket: Ticket) pattern escalation {
  maxRounds 1
  rungs [total]
}
AGENT
node_modules/.bin/agentvibe check src/entry.agent
node_modules/.bin/agentvibe build src/entry.agent
test -s .agentvibe/build/src/entry.d.vibe.ts
node --input-type=module <<'JS'
import assert from "node:assert/strict"
import { Effect } from "effect"
import { Bill } from "./.agentvibe/build/src/entry.js"
import { lower } from "agentvibe/lower"
assert.equal((await Effect.runPromise(Bill({amount:41}))).result,41)
assert.deepEqual(lower({fileName:"plain.agent",source:"const n=1"}).diagnostics,[])
JS
node_modules/.bin/agentvibe prompt | cmp - "$project/SKILL.md"
