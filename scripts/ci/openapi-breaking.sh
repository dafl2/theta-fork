#!/usr/bin/env bash
#
# CHECK 3 of 4, and the one that matters (spec §3.5): no breaking contract
# change reaches main unannounced.
#
#     scripts/ci/openapi-breaking.sh [BASE_REF]
#
# Compares the committed backend/openapi.json against the same file on the base
# ref (default `origin/main`) with `oasdiff breaking`, which knows the
# difference between "added an optional field" (fine, ships silently, D17) and
# "removed a response field / narrowed an enum / added a required parameter"
# (a break, and every shipped Expo binary is a consumer that cannot be
# redeployed with the server).
#
# OVERRIDING IT IS A HUMAN ACT, and nothing automates it. The commit carrying
# the break gets a
#   Contract-Break: <deprecation entry>
# trailer naming the deprecation it implements (D17), and then somebody merges
# a red check on purpose. NOTHING PARSES THAT TRAILER — not this script, and
# not the workflow either: a gate that switches itself off when it finds a
# string in a commit message is a gate anyone can write their way past, which
# is the same objection as silencing it with an environment variable. The
# trailer is the permanent trace in history; the red check is what makes
# accepting the break a decision somebody has to take, not a step that passes
# quietly. OSO-482 is where this header used to claim the workflow read it.
#
# `--err-ignore` below is not that kind of override: it is a standing
# allowlist for one named finding shape, not a per-commit escape hatch. See
# oasdiff-open-enum-ignore.txt in this directory for what it covers and why
# (OSO-728, D15's open `notificationType` enum).
#
# THE BINARY. oasdiff is a Go program with a maintained GitHub Action, which is
# what CI uses. Locally, put it on PATH (`brew install oasdiff`, or the release
# tarball from github.com/oasdiff/oasdiff) or point $OASDIFF at it. It is NOT
# auto-downloaded: a CI script that fetches and executes a binary from the
# internet is a supply-chain decision, not a convenience.
#
# `@redocly/cli` is NOT a substitute. It lints an OpenAPI document; it does not
# do breaking-change analysis, and swapping it in believing it does would leave
# the gate green and absent.
set -euo pipefail

cd "$(dirname "$0")/../.."

BASE_REF="${1:-origin/main}"
OASDIFF_BIN="${OASDIFF:-oasdiff}"

if ! command -v "$OASDIFF_BIN" >/dev/null 2>&1; then
  echo "oasdiff not found (looked for '$OASDIFF_BIN')." >&2
  echo "Install it, or set OASDIFF=/path/to/oasdiff. See the header of this script." >&2
  exit 127
fi

BASE_DOC="$(mktemp)"
trap 'rm -f "$BASE_DOC"' EXIT

if ! git show "$BASE_REF:backend/openapi.json" > "$BASE_DOC" 2>/dev/null; then
  echo "No openapi.json on $BASE_REF — nothing to compare against yet."
  echo "(This is the expected answer until the first commit carrying the document lands.)"
  exit 0
fi

"$OASDIFF_BIN" breaking "$BASE_DOC" backend/openapi.json --fail-on ERR \
  --err-ignore "$(dirname "$0")/oasdiff-open-enum-ignore.txt"
echo "no breaking contract change against $BASE_REF."
