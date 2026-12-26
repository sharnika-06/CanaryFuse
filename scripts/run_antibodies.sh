#!/usr/bin/env bash
set -euo pipefail

<<<<<<< HEAD
if [[ "$#" -ne 0 ]]; then
  echo "Usage: ./scripts/run_antibodies.sh"
  echo "This runner tests the checked-out Guard and Upgrade Manager source; it does not accept a WASM hash."
  exit 2
fi

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
echo "Running Soroban antibody replays against Guard and Upgrade Manager"
cd "$ROOT_DIR/contracts"
cargo test -p canary_antibodies --test antibodies -- --nocapture
=======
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

>>>>>>> 4e5c8ece941e0f1533a0689c49748eb397f10d69
