#!/usr/bin/env bash
set -euo pipefail
cli=(node bin/agentvibe.mjs)
"${cli[@]}" check examples/*.agent
npm test
npm run eval
receipts=$(mktemp -d)
trap 'rm -rf "$receipts"' EXIT
node examples/run.mjs >"$receipts/first"
node examples/run.mjs >"$receipts/second"
cmp "$receipts/first" "$receipts/second"
cat "$receipts/first"
bash test/package.sh
