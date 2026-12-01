#!/usr/bin/env bash
# Is the tracked tree fit to be public? (Open-source plan, 1i.)
#
#   scripts/check-publishable.sh            # report; exit 0 unless PUBLISHABLE_STRICT=1
#   PUBLISHABLE_STRICT=1 scripts/check-publishable.sh   # exit 1 on any finding
#
# Two checks, both over TRACKED files only (git archive HEAD — an untracked
# .env or a local worktree never counts, and never hides a tracked problem):
#
#   1. Paths that belong in theta-internal, not here: docs/superpowers/,
#      docs/runbooks/, docs/port/, docs/linear-archive/, and the Neureal font
#      (licensed for our use only, not for redistribution).
#   2. gitleaks with .gitleaks.toml: the default secret rules plus internal
#      IPs/hosts, staff mail domains, customer names. Accepted false positives
#      are fingerprints in .gitleaksignore.
#
# Needs `gitleaks` (v8.30+) on PATH, or GITLEAKS=/path/to/gitleaks.
# Report-only by default while the clean-up PRs land; CI flips it to blocking
# by setting PUBLISHABLE_STRICT=1 in .github/workflows/ci-publishable.yml.
set -uo pipefail

ROOT="$(git rev-parse --show-toplevel)"
cd "$ROOT"
GITLEAKS="${GITLEAKS:-gitleaks}"
failed=0

echo "== Paths that must not be public"
bad_paths="$(git ls-files \
  | grep -E '^docs/(superpowers|runbooks|port|linear-archive)/|(^|/)[^/]*neureal[^/]*\.(otf|woff2?|ttf)$' -i || true)"
if [ -n "$bad_paths" ]; then
  echo "$bad_paths" | sed 's/^/  /'
  echo "  -> $(echo "$bad_paths" | wc -l) path(s); move them to theta-internal or untrack them."
  failed=1
else
  echo "  none"
fi

echo "== gitleaks (tracked files at HEAD)"
if ! command -v "$GITLEAKS" >/dev/null 2>&1; then
  echo "  gitleaks not found (set GITLEAKS= or install v8.30+)" >&2
  exit 2
fi
tree="$(mktemp -d)"
trap 'rm -rf "$tree"' EXIT
git archive HEAD | tar -x -C "$tree"
# The config and ignore file come from the tree being scanned, so a PR that
# adds an ignore is reviewed in the same diff.
# Scan from inside the copy so reported paths (and .gitleaksignore
# fingerprints) are repo-relative.
if ! (cd "$tree" && "$GITLEAKS" dir . \
    --config "$ROOT/.gitleaks.toml" \
    --gitleaks-ignore-path "$ROOT/.gitleaksignore" \
    --no-banner --redact=60 --exit-code 1 \
    --report-format csv --report-path "$tree.csv" >/dev/null 2>&1); then
  if [ ! -s "$tree.csv" ]; then
    echo "  gitleaks failed to run" >&2
    exit 2
  fi
  # RuleID,Commit,File,SymlinkFile,Secret,Match,StartLine,...  → rule, file:line
  python3 - "$tree.csv" <<'PY'
import csv, sys, collections
rows = list(csv.DictReader(open(sys.argv[1])))
by = collections.Counter(r["RuleID"] for r in rows)
for r in sorted(rows, key=lambda r: (r["RuleID"], r["File"], int(r["StartLine"]))):
    print(f'  {r["RuleID"]:20} {r["File"].removeprefix("./")}:{r["StartLine"]}')
print("  -- by rule: " + ", ".join(f"{k}={v}" for k, v in sorted(by.items())))
print(f"  -> {len(rows)} finding(s). Fingerprint for .gitleaksignore: <file>:<rule>:<line>")
PY
  rm -f "$tree.csv"
  failed=1
else
  echo "  none"
fi

if [ "$failed" = 1 ]; then
  if [ "${PUBLISHABLE_STRICT:-0}" = 1 ]; then
    echo "NOT publishable."
    exit 1
  fi
  echo "NOT publishable (report-only: PUBLISHABLE_STRICT is not 1)."
fi
exit 0
