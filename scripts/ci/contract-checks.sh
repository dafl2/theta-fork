#!/usr/bin/env bash
#
# All four contract gates from spec §3.5, in order, as one command:
#
#     pnpm contract:check            # from the repo root
#     scripts/ci/contract-checks.sh
#
#   1. the committed openapi.json is not stale
#   2. the generated client types are not stale, and compile
#   3. no breaking contract change against origin/main   (needs oasdiff)
#   4. next-app compiles against the generated client
#
# THE HONEST CAVEAT, from the spec and worth repeating where somebody will read
# it: every guarantee these four provide degrades to a convention the day the
# gate is disabled "because a release is urgent". They are infrastructure, not
# a style check.
#
# Check 3 is SKIPPED with a warning when oasdiff is not installed, so that a
# developer without it still gets the other three; CI installs it through the
# official action, where a missing binary fails the job.
set -euo pipefail

cd "$(dirname "$0")/../.."

echo "== 1/4  openapi.json is current"
scripts/ci/openapi-check.sh

echo
echo "== 2/4  the generated client is current"
scripts/ci/client-check.sh

echo
echo "== 3/4  no breaking contract change"
set +e
scripts/ci/openapi-breaking.sh "${BASE_REF:-origin/main}"
breaking_status=$?
set -e
skipped=0
if [ "$breaking_status" -eq 127 ]; then
  echo "SKIPPED — oasdiff is not installed locally. CI still runs it." >&2
  skipped=1
elif [ "$breaking_status" -ne 0 ]; then
  exit "$breaking_status"
fi

echo
echo "== 4/4  next-app compiles against the client"
pnpm --dir next-app typecheck

echo
# Report what actually ran. Saying "all four passed" when oasdiff was missing is
# how a green line comes to mean less than the reader thinks it does — and
# oasdiff IS missing on this host, so that was the normal case, not the corner.
if [ "$skipped" -eq 1 ]; then
  echo "3 of 4 contract checks passed. Check 3 (breaking change) was SKIPPED —"
  echo "oasdiff is not installed here. Install it, or rely on CI, before reading"
  echo "this as 'no breaking change'."
else
  echo "all four contract checks passed."
fi
