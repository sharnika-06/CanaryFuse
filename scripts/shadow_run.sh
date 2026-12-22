#!/usr/bin/env bash
set -euo pipefail

BASELINE="${1:-}"
CANDIDATE="${2:-}"
REQUESTS="${3:-}"
if [[ ! -f "$BASELINE" || ! -f "$CANDIDATE" || ! -f "$REQUESTS" ]]; then
  echo "Usage: ./scripts/shadow_run.sh <baseline_guard.wasm> <candidate_guard.wasm> <requests.json>" >&2
  exit 2
fi

BASELINE="$(cd "$(dirname "$BASELINE")" && pwd)/$(basename "$BASELINE")"
CANDIDATE="$(cd "$(dirname "$CANDIDATE")" && pwd)/$(basename "$CANDIDATE")"
REQUESTS="$(cd "$(dirname "$REQUESTS")" && pwd)/$(basename "$REQUESTS")"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT/contracts"
echo "Offline replay from fresh state; this is not live shadowing or promotion evidence." >&2
CANARY_BASELINE_WASM="$BASELINE" CANARY_CANDIDATE_WASM="$CANDIDATE" CANARY_REQUESTS="$REQUESTS" cargo test -p canary_bot_wallet --test shadow_replay -- --ignored --nocapture

