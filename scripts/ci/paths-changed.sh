#!/usr/bin/env bash
#
# Did this push or PR touch any file matching $1 (an extended regex)? Writes
# `run=true` or `run=false` to $GITHUB_OUTPUT.
#
# The `changes` job of ci-frontend.yml and ci-backend.yml calls it. Those
# workflows run on EVERY pull request, because their gate jobs are required
# checks on main — and a required check whose workflow a trigger-level `paths:`
# filter skipped never reports, which blocks the PR forever. So the path filter
# lives here instead, and the expensive jobs skip themselves on `run=false`.
#
# Reads the changed files from the API rather than from git, so the job needs
# no history: a PR's files are what GitHub's own `paths:` filter compares (the
# PR's diff against its merge base), and a push compares `before...after`.
# When it cannot tell — a manual run, a new branch, a push of 300 or more
# files (the compare API's limit) — it says `true`: running the checks for
# nothing costs minutes, skipping them wrongly lets a broken change through.
set -euo pipefail

pattern=$1

decide() {
  echo "run=$1" >> "$GITHUB_OUTPUT"
  echo "run=$1 ($2)"
}

case "$GITHUB_EVENT_NAME" in
  pull_request)
    files=$(gh api --paginate "repos/$GITHUB_REPOSITORY/pulls/$PR_NUMBER/files" --jq '.[].filename')
    ;;
  push)
    if [[ "$BEFORE" =~ ^0+$ ]]; then
      decide true "new branch"
      exit 0
    fi
    files=$(gh api "repos/$GITHUB_REPOSITORY/compare/$BEFORE...$AFTER" --jq '.files[].filename')
    if [ "$(printf '%s\n' "$files" | grep -c .)" -ge 300 ]; then
      decide true "300+ files, past the compare API's limit"
      exit 0
    fi
    ;;
  *)
    decide true "$GITHUB_EVENT_NAME"
    exit 0
    ;;
esac

if matched=$(printf '%s\n' "$files" | grep -E "$pattern"); then
  decide true "$(printf '%s\n' "$matched" | wc -l) matching file(s), first: $(printf '%s\n' "$matched" | head -1)"
else
  decide false "no matching files"
fi
