#!/usr/bin/env bash
set -euo pipefail

CANDIDATE="${1:-}"
if [[ -z "$CANDIDATE" ]]; then
  echo "Usage: ./scripts/shadow_run.sh <candidate_wasm_hash>"
  exit 2
fi

echo "Shadowing candidate $CANDIDATE against live payment requests"
echo "would_allow/would_block observations are advisory and never authorize spending"

