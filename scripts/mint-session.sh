#!/usr/bin/env bash
#
# Mint an /api/v1 session and print its raw token on stdout.
#
#     export THETA_SESSION_TOKEN="$(scripts/mint-session.sh)"
#     scripts/mint-session.sh --host http://localhost:3000
#     scripts/mint-session.sh --save        # also write it to the token file
#
# WHY THE ENDPOINT AND NOT THE DATABASE
# -------------------------------------
# `POST /api/v1/sessions` is the real sign-in path: it verifies the password,
# refuses a suspended or unactivated account, stamps `expires_at` from
# `SESSION_TTL_DAYS` and leaves a row that `DELETE /sessions/{id}` can revoke.
# Inserting a `sessions` row by hand skips every one of those and produces a
# credential the running service never agreed to issue.
#
# The response carries the token in its BODY as well as in the `_t` cookie —
# one row, two carriers (D6), because the Expo binary has no cookie jar. Only
# for a request with no `Origin` header, which curl does not send (`bodyToken`
# in backend/src/auth/session.ts): do not add one here. That
# body token is what this prints, and it is what `scripts/screenshot.py` sets
# as `_t` to capture a signed-in page.
#
# `X-Theta-Client` is sent because it is REQUIRED here: `POST /sessions` is a
# mutation and is deliberately NOT exempt from the client-header guard (see the
# header of backend/src/http/client-header.ts — login CSRF is a real attack).
# Only bearer-authenticated requests are exempt, and a sign-in has no bearer
# token yet by definition.
#
# CREDENTIALS never live in this repository. In order — set BOTH variables or
# neither, because if either is missing the file below supplies both:
#   1. `THETA_EMAIL` / `THETA_PASSWORD` in the environment
#   2. `~/.config/theta/stage.env` (override with `THETA_CREDENTIALS_FILE`),
#      a shell-sourced file:
#
#          THETA_EMAIL=you@example.com
#          THETA_PASSWORD=…
#
#      `chmod 600` it. It is outside the tree on purpose: a credentials file in
#      the repo is one `git add -A` away from being published.
set -euo pipefail

host="${THETA_HOST:-https://stage.theta.dk}"
credentials_file="${THETA_CREDENTIALS_FILE:-$HOME/.config/theta/stage.env}"
token_file="${THETA_TOKEN_FILE:-$HOME/.config/theta/session-token}"
save=0

usage() {
  cat <<MSG
usage: scripts/mint-session.sh [--host URL] [--save]

Signs in over POST /api/v1/sessions and prints the raw session token.

  --host URL   default \$THETA_HOST or https://stage.theta.dk
  --save       also write the token to \$THETA_TOKEN_FILE
               (default $token_file, mode 600), which
               scripts/screenshot.py reads when THETA_SESSION_TOKEN is unset

Credentials come from THETA_EMAIL / THETA_PASSWORD, falling back to
$credentials_file. Read the header of this file for the rest.
MSG
}

while [ $# -gt 0 ]; do
  case "$1" in
    --host) host="${2:?--host needs a URL}"; shift 2 ;;
    --host=*) host="${1#--host=}"; shift ;;
    --save) save=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "unknown argument: $1" >&2; echo "try --help" >&2; exit 2 ;;
  esac
done

host="${host%/}"

if [ -z "${THETA_EMAIL:-}" ] || [ -z "${THETA_PASSWORD:-}" ]; then
  if [ -f "$credentials_file" ]; then
    set -a
    # shellcheck disable=SC1090  # path is configuration, not a fixed file
    . "$credentials_file"
    set +a
  fi
fi

if [ -z "${THETA_EMAIL:-}" ] || [ -z "${THETA_PASSWORD:-}" ]; then
  cat >&2 <<MSG
NO CREDENTIALS CONFIGURED.

Set them in the environment:

    export THETA_EMAIL=you@example.com
    export THETA_PASSWORD=…            # from your password manager, not a file in the repo

or create $credentials_file with those two lines and \`chmod 600\` it.
MSG
  exit 1
fi

# Built by python so the password is escaped as JSON rather than by hand, and
# passed on stdin so it never appears in the process table.
body="$(python3 -c '
import json, os
print(json.dumps({"login": os.environ["THETA_EMAIL"], "password": os.environ["THETA_PASSWORD"]}))
')"

response="$(printf '%s' "$body" | curl -sS -X POST "$host/api/v1/sessions" \
  -H 'Content-Type: application/json' \
  -H 'X-Theta-Client: theta-mint-session/1.0' \
  -w $'\n%{http_code}' \
  --data-binary @-)"

status="${response##*$'\n'}"
payload="${response%$'\n'*}"

if [ "$status" = "201" ]; then
  token="$(printf '%s' "$payload" | python3 -c '
import json, sys
print(json.load(sys.stdin)["data"]["token"])
')"
  if [ "$save" = "1" ]; then
    mkdir -p "$(dirname "$token_file")"
    ( umask 077; printf '%s\n' "$token" >"$token_file" )
    echo "token written to $token_file" >&2
  fi
  printf '%s\n' "$token"
  exit 0
fi

# The refusal. Anything that is not JSON with an `error.code` — a proxy page, a
# 404 from a mistyped --host — falls through to the catch-all below.
code="$(printf '%s' "$payload" | python3 -c '
import json, sys
try:
    print(json.load(sys.stdin).get("error", {}).get("code", ""))
except Exception:
    print("")
' 2>/dev/null || true)"

case "$code" in
  invalidCredentials)
    cat >&2 <<MSG
CREDENTIALS REJECTED by $host (401 invalidCredentials).

The email and password reached the service and it said no. The same answer
covers an unknown address, a wrong password and an unactivated account — by
design, so it does not confirm which accounts exist. Check the address and
password you configured; a fresh account also has to be activated before it
can sign in.
MSG
    ;;
  rateLimited)
    echo "RATE LIMITED by $host (429). Wait and retry — sign-in is limited per origin and per submitted login." >&2
    ;;
  clientHeaderRequired)
    echo "REFUSED by $host (403 clientHeaderRequired). The service rejected this client's header or origin." >&2
    ;;
  *)
    # Truncated: a wrong --host lands on the Next.js 404, which is a hundred
    # kilobytes of HTML and tells you nothing the first line has not.
    echo "UNEXPECTED $status from $host/api/v1/sessions:" >&2
    printf '%.500s\n' "$payload" >&2
    ;;
esac
exit 1
