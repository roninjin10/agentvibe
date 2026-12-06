#!/usr/bin/env bash
set -euo pipefail
project=$PWD
consumer=$(mktemp -d)
trap 'rm -rf "$consumer"' EXIT
npm pack --silent --pack-destination "$consumer"
cd "$consumer"
echo '{"name":"consumer","private":true,"type":"module"}' >package.json
npm install --offline --no-audit --no-fund ./agentvibe-*.tgz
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
