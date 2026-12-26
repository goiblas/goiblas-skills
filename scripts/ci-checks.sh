#!/usr/bin/env bash
# Single source of the repo checks: .github/workflows/validate.yml runs this same script.
set -euo pipefail

cd "$(dirname "$0")/.."

echo "==> check-references"
node scripts/check-references.mjs

echo "==> tests"
node --test plugins/factory/tests/*.test.mjs

# Not --strict: it fails on the missing `version`, which is intentionally absent so every commit updates the plugin.
echo "==> claude plugin validate"
if command -v claude >/dev/null 2>&1; then
  claude plugin validate plugins/goiblas
  claude plugin validate plugins/factory
  claude plugin validate .
elif [ -n "${CI:-}" ]; then
  echo "claude CLI is required in CI" >&2
  exit 1
else
  echo "skipped: claude CLI not on PATH"
fi
