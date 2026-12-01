#!/usr/bin/env bash
#
# CHECK 2 of 4 (spec §3.5): the generated client types are not stale, and they
# compile.
#
# `src/schema.d.ts` is generated from backend/openapi.json and is never edited
# by hand. This regenerates it, fails on a diff, and then typechecks the ~150
# hand-written lines that sit on top of it — which is what catches a contract
# change that the client's own code cannot survive (a removed response field
# it unwraps, say).
set -euo pipefail

cd "$(dirname "$0")/../.."

pnpm --dir packages/api-client generate

if ! git diff --exit-code --stat -- packages/api-client/src/schema.d.ts; then
  cat >&2 <<'MSG'

packages/api-client/src/schema.d.ts is STALE. Run

    pnpm --dir packages/api-client generate

and commit it together with the openapi.json change that caused it. Do not edit
the file by hand — the next build overwrites it.
MSG
  exit 1
fi

pnpm --dir packages/api-client typecheck
echo "the generated client is current and compiles."
