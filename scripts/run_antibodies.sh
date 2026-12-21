#!/usr/bin/env bash
set -euo pipefail

if [[ "$#" -ne 0 ]]; then
  echo "Usage: ./scripts/run_antibodies.sh"
  echo "This runner tests the checked-out Guard and Upgrade Manager source; it does not accept a WASM hash."
  exit 2
fi

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
echo "Running Soroban antibody replays against Guard and Upgrade Manager"
cd "$ROOT_DIR/contracts"
cargo test -p canary_antibodies --test antibodies -- --nocapture
