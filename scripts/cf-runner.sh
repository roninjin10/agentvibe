#!/usr/bin/env bash
# Start one clean Cloudflare runner for a queued AgentVibe Actions job.
set -euo pipefail
repo=roninjin10/agentvibe
name="agentvibe-$(date +%s)-$$"
empty=$(mktemp -d)
trap 'rmdir "$empty"' EXIT
AGENTVIBE_JIT=$(GH_TOKEN="$(gh auth token)" gh api --method POST "repos/$repo/actions/runners/generate-jitconfig" \
  -f name="$name" -F runner_group_id=1 -f 'labels[]=self-hosted' -f 'labels[]=agentvibe-cfbox' --jq .encoded_jit_config)
export AGENTVIBE_JIT
"${CFBOX:-$HOME/.vibe-orch/bin/cfbox}" run --cpu 4 --env-pass AGENTVIBE_JIT "$empty" -- bash -lc '
  set -euo pipefail
  mkdir -p /tmp/actions-runner && cd /tmp/actions-runner
  archive=actions-runner-linux-x64-2.338.2.tar.gz
  curl --retry 3 --fail --silent --show-error --location "https://github.com/actions/runner/releases/download/v2.338.2/$archive" -o "$archive"
  echo "baebf204307bac6193480852732f0aba2ae97b6c5597c244f4d5558390147c40  $archive" | sha256sum -c -
  tar xzf "$archive"
  jit=$AGENTVIBE_JIT
  unset AGENTVIBE_JIT
  RUNNER_ALLOW_RUNASROOT=1 timeout 20m ./run.sh --jitconfig "$jit"
'
