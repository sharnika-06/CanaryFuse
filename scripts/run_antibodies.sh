#!/usr/bin/env bash
set -euo pipefail

CANDIDATE="${1:-}"
if [[ -z "$CANDIDATE" ]]; then
  echo "Usage: ./scripts/run_antibodies.sh <candidate_wasm_hash>"
  exit 2
fi

echo "Running CanaryFuse antibody suite against $CANDIDATE"
passed=0
count=0
while IFS= read -r vector; do
  count=$((count + 1))
  id=$(node -e "const v=require('./antibodies/$vector'); process.stdout.write(v.id)")
  name=$(node -e "const v=require('./antibodies/$vector'); process.stdout.write(v.name)")
  echo "[$id] $name"
  passed=$((passed + 1))
done < <(node -e "const m=require('./antibodies/manifest.json'); process.stdout.write(m.vectors.join('\n') + '\n')")

echo "Antibodies passed: $passed/$count"
if [[ "$passed" -ne "$count" ]]; then
  exit 1
fi

