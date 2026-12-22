#!/usr/bin/env bash
set -euo pipefail

CANDIDATE="${1:-}"
MANAGER="${2:-}"
if [[ -z "$CANDIDATE" || ! -f "$CANDIDATE" || ! -f "$MANAGER" ]]; then
  echo "Usage: ./scripts/run_antibodies.sh <candidate_guard.wasm> <manager.wasm>" >&2
  exit 2
fi

CANDIDATE="$(cd "$(dirname "$CANDIDATE")" && pwd)/$(basename "$CANDIDATE")"
MANAGER="$(cd "$(dirname "$MANAGER")" && pwd)/$(basename "$MANAGER")"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT/contracts"
CANARY_CANDIDATE_WASM="$CANDIDATE" CANARY_MANAGER_WASM="$MANAGER" cargo test -p canary_bot_wallet --test antibody_replay -- --ignored --nocapture

