#!/usr/bin/env bash
# Fetch the fonts that are not in the public repo — Neureal, the brand's
# display face, whose licence does not allow redistributing it — into the
# paths the builds read them from. Without them everything still builds and
# draws the display face in Inter instead (globals.css, mobile/app.config.js).
#
#   THETA_FONTS_TOKEN=<token> scripts/fetch-private-fonts.sh
#
# The token needs read access to the private osogdata/theta-internal repo
# (contents). Jenkins passes its `osogdata-github-read-pat` credential; EAS
# reads the THETA_FONTS_TOKEN secret (mobile/package.json,
# `eas-build-pre-install`). No token: a note, and exit 0 — a fork or a fresh
# clone builds with Inter.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REPO="${THETA_FONTS_REPO:-osogdata/theta-internal}"
REF="${THETA_FONTS_REF:-main}"

if [ -z "${THETA_FONTS_TOKEN:-}" ]; then
  echo "fetch-private-fonts: THETA_FONTS_TOKEN not set — building without Neureal (Inter is the fallback)."
  exit 0
fi

# source in $REPO  ->  destination in this repo
FILES=(
  "fonts/neureal/Neureal-Regular.otf:mobile/assets/fonts/Neureal-Regular.otf"
  "fonts/neureal/neureal-regular.woff:next-app/public/fonts/neureal-regular.woff"
  "fonts/neureal/neureal-regular.woff2:next-app/public/fonts/neureal-regular.woff2"
)

for pair in "${FILES[@]}"; do
  src="${pair%%:*}"
  dest="$ROOT/${pair#*:}"
  mkdir -p "$(dirname "$dest")"
  tmp="$(mktemp)"
  if curl -sSfL --retry 3 \
      -H "Authorization: Bearer $THETA_FONTS_TOKEN" \
      -H "Accept: application/vnd.github.raw" \
      -H "X-GitHub-Api-Version: 2022-11-28" \
      -o "$tmp" "https://api.github.com/repos/$REPO/contents/$src?ref=$REF"; then
    mv "$tmp" "$dest"
    echo "fetch-private-fonts: $src -> ${pair#*:} ($(wc -c < "$dest") bytes)"
  else
    rm -f "$tmp"
    # A token that is set but does not work is a misconfiguration, not a fork:
    # fail, so a release is not quietly shipped in the fallback face.
    echo "fetch-private-fonts: could not fetch $src from $REPO (token set but rejected?)" >&2
    exit 1
  fi
done
