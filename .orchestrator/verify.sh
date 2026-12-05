#!/bin/bash
cd "$(dirname "$0")/.."
L=".orchestrator/logs/verify-$1.log"; : > "$L"
for c in typecheck build test test:py smoke; do
  echo "=== $c" >> "$L"; npm run $c >> "$L" 2>&1; echo "=== $c exit=$?" >> "$L"
done
echo "=== DONE" >> "$L"
