#!/usr/bin/env bash
#
# No dynamically built text in Drizzle's `sql.raw()` and `.execute()` or
# postgres.js's `.unsafe()` (OSO-1616 #9). The rules, and how to mark a call that has to
# build its text, are in backend/semgrep/raw-sql.yaml.
#
# Three steps: the rules against their own fixtures, so a rule that stopped
# matching fails here instead of passing everything; every `nosemgrep` in the
# scanned code, which must name a rule and give a reason; then the scan of the
# backend's shipped and tooling code. backend/test/ is left out: its `.unsafe()` calls
# build fixtures from the test's own values.
#
# Needs semgrep on PATH (CI pins the version: .github/workflows/ci-contract.yml).
# Local rules only: no login, no registry, no metrics.
set -euo pipefail

cd "$(dirname "$0")/../.."

semgrep --test --metrics=off --disable-version-check --quiet backend/semgrep

SCANNED=(backend/src backend/tools backend/scripts backend/drizzle.config.ts)

# semgrep honours "nosem" and "nosemgrep", in any case and in any comment: a
# bare one silences every rule, a trailing one hides in a long line, and one
# without a reason tells the reviewer nothing. So the only form allowed is a
# comment line of its own naming one of the rule file's ids.
ids=$(sed -n 's/^  - id: //p' backend/semgrep/raw-sql.yaml | paste -sd'|')
bare=$(grep -rnIi "nosem" "${SCANNED[@]}" \
  | grep -vE "^[^:]+:[0-9]+:[[:space:]]*// nosemgrep: ($ids) -- [^[:space:]]" || true)
if [ -n "$bare" ]; then
  echo "A nosemgrep must be a line of its own: // nosemgrep: <rule id> -- <reason>" >&2
  echo "$bare" >&2
  exit 1
fi

semgrep scan --config backend/semgrep/raw-sql.yaml --error \
  --metrics=off --disable-version-check --quiet \
  "${SCANNED[@]}"
