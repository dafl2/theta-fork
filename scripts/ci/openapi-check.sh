#!/usr/bin/env bash
#
# CHECK 1 of 4 (spec §3.5): the committed contract is not stale.
#
# Regenerates backend/openapi.json from the live route table and fails if it
# differs from what is committed. A document that has drifted from the code is
# worse than no document: the client is generated from it, so every consumer
# would be typed against an API that no longer exists.
set -euo pipefail

cd "$(dirname "$0")/../.."

pnpm --dir backend openapi:dump

if ! git diff --exit-code --stat -- backend/openapi.json; then
  cat >&2 <<'MSG'

openapi.json is STALE: the route schemas produce a different document from the
one committed. Run

    pnpm --dir backend openapi:dump
    pnpm --dir packages/api-client generate

and commit both files with the change that caused them.
MSG
  exit 1
fi

echo "openapi.json is current."
