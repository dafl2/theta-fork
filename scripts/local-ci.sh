#!/usr/bin/env bash
#
# THE FAST LOOP, OPT-IN. Runs what .github/workflows/ci-*.yml runs, on this
# machine, before you push. No hook runs it; you do.
#
# CI on GitHub Actions is the authority and the gate. This script exists so you
# can find out in three minutes instead of six, and so a red branch never costs
# billed minutes at all — which is most of why the bill was a problem. That only
# holds on an idle machine with FIVE OR MORE CORES: below that, or with other
# lanes building and testing here, it is slower than Actions and its locks make
# you queue. Then just push.
#
# It is still written to fail loudly rather than plausibly. For one night it WAS
# the only gate, and in that night it was wrong seven times; every guard below
# is one of those. A gate you cannot trust is worse than no gate, whether or not
# something else is checking behind it.
#
#   ./scripts/local-ci.sh          # from anywhere in the worktree
#
# Exit code:
#   0  every gate that can run here passed  -> push it
#   1  a gate failed, or the run could not be trusted -> fix it first
#   2  UNGATED: the wire changed and oasdiff is missing -> Actions will check it,
#      but say so in the PR rather than assuming
#
# It picks jobs from what the branch changes (committed, staged, unstaged and
# untracked), and preflights the workspaces those jobs need.
#
# INSTALL BOTH WORKSPACES FIRST, whatever your diff touches — the contract
# gates generate the client, so a backend-only change still needs the root one:
#
#   pnpm install --frozen-lockfile
#   pnpm install --frozen-lockfile --dir backend
#
# Gate 3 (breaking contract change) needs `oasdiff` on PATH, or $OASDIFF
# pointing at it: https://github.com/oasdiff/oasdiff/releases. Without it a
# wire-changing branch exits 2 rather than silently skipping the check.
#
# TWO RESOURCE LOCKS, because this is a shared machine. The Next build and the
# backend suite each take an exclusive flock: concurrent Next builds exhaust
# memory, and one vitest run used to hold 30-45 Postgres connections against
# a max_connections of 100 (about 5 since OSO-772 closed each test file's
# pools). A run that sits for a few minutes is queueing, not
# hanging. Set THETA_CI_LOCK_DIR if /tmp is not shared between the users who
# need to queue against each other.
#
# WHY IT IS THIS PARANOID. In one night this gate was wrong six times: it
# passed with no node_modules (lint and ratchets both exit 0 without them); it
# printed a full green over an empty file list; it was corrupted by being
# edited mid-run (bash reads scripts lazily); a truncated copy died with a
# syntax error instead of refusing; a preflight scoped to the diff rather
# than to the jobs produced a spurious failure that read like a broken import;
# and a branch touching only scripts/ selected no job and printed a green.
# Every guard below is one of those. Treat its output as a claim to check, not
# an answer: an empty file list, a job that did not appear, a run that finished
# too fast, or an error that reads like the repo is broken are all worth a
# second look before you believe them.
set -uo pipefail

# RUN FROM A SNAPSHOT OF MYSELF.
#
# Bash reads a script lazily — it seeks through the file as it executes. If this
# file is edited while a lane is running it (four lanes share it, and it has been
# edited several times tonight), the running shell resumes at a byte offset that
# now means something else. The failure is silent and the result is garbage
# whatever it prints. Lane C caught a run that started 47 seconds before an edit
# and correctly discarded it rather than trusting the output.
#
# So: copy self, exec the copy, delete the copy on exit. The lock paths below are
# absolute, so a snapshot still queues with the other lanes exactly as before.
if [ -z "${LCI_SNAPSHOT:-}" ]; then
  __snap="$(mktemp "${TMPDIR:-/tmp}/local-ci.XXXXXXXX.sh")"
  cat "$0" > "$__snap"
  chmod +x "$__snap"
  # A snapshot taken while the source was being rewritten is a TRUNCATED script,
  # and bash will run it until it hits the cut and die with something like
  # "syntax error near unexpected token `fi`". That looks nothing like a gate
  # failure, and Lane A nearly merged through one. Parse the copy before
  # trusting it: a corrupt read must refuse loudly, not fail strangely.
  if ! bash -n "$__snap" 2>/dev/null; then
    echo "local-ci.sh: the snapshot did not parse — the script was probably" >&2
    echo "  mid-edit when this run started. Nothing was checked. Re-run." >&2
    rm -f "$__snap"
    exit 1
  fi
  LCI_SNAPSHOT="$__snap" exec "$__snap" "$@"
fi
trap 'rm -f "$LCI_SNAPSHOT"' EXIT

ROOT="$(git rev-parse --show-toplevel)"
cd "$ROOT" || exit 1

BASE="${BASE:-origin/main}"
BUILD_LOCK="${THETA_CI_LOCK_DIR:-${TMPDIR:-/tmp}}/theta-local-ci-build.lock"
BACKEND_LOCK="${THETA_CI_LOCK_DIR:-${TMPDIR:-/tmp}}/theta-local-ci-backend.lock"
# Gate 3 needs oasdiff on PATH, or $OASDIFF pointing at it. See the header.
export OASDIFF="${OASDIFF:-oasdiff}"

RED=$'\033[31m'; GRN=$'\033[32m'; YEL=$'\033[33m'; RST=$'\033[0m'
declare -a RESULTS=()
RAN_ANY=0
FAILED=0
UNGATED=0

step() { # step <name> <cmd...>
  local name="$1"; shift
  echo "── $name"
  if "$@" > /tmp/lci.$$.log 2>&1; then
    RESULTS+=("${GRN}PASS${RST}  $name")
  else
    RESULTS+=("${RED}FAIL${RST}  $name")
    FAILED=1
    echo "${RED}--- $name failed; last 40 lines ---${RST}"
    tail -40 /tmp/lci.$$.log
  fi
  rm -f /tmp/lci.$$.log
}

# What this branch touches. Deliberately the UNION of three things:
#   1. commits since the merge-base   2. staged   3. unstaged   4. untracked
#
# Untracked matters because a change whose only content is a NEW file — a new
# test, a new component — is invisible to all three diff forms. That failed
# safe (it printed NOTHING TO CHECK rather than a green), but "safe" is not
# "right": the branch does have work and the gate should check it.
#
# Using only the commit range is a FALSE GREEN generator: with work staged but
# not yet committed, the range is empty, so the script selects no jobs, runs
# nothing, and prints "All gates that can run here passed." That is the worst
# possible output — a confident pass over an unexamined tree. Found by Lane C on
# OSO-467, who noticed only because the printed file list was blank.
CHANGED="$( { git diff --name-only "$(git merge-base HEAD "$BASE")"..HEAD
              git diff --name-only                        # unstaged, tracked
              git diff --name-only --cached               # staged
              git ls-files --others --exclude-standard    # new, untracked
            } | sort -u | grep -v '^$' )"

if [ -z "$CHANGED" ]; then
  echo "${RED}NOTHING TO CHECK${RST}: no differences against $BASE, staged or unstaged."
  echo "  This is not a pass. Either you are on the wrong branch, BASE is wrong,"
  echo "  or your work is not where you think it is. Refusing to print a green"
  echo "  summary over an empty file list."
  exit 1
fi
touched() { grep -qE "$1" <<< "$CHANGED"; }

# ---------------------------------------------------------------- preflight
# A gate that runs without dependencies installed does not fail — it passes
# vacuously. `pnpm lint` and `pnpm run ratchets` both exit 0 in a worktree with
# no node_modules, which would read as a green gate on an unbuilt tree. Refuse
# to run at all rather than hand back a reassuring lie.
need_modules() { # need_modules <dir> <workspace label>
  if [ ! -d "$ROOT/$1/node_modules" ]; then
    echo "${RED}PREFLIGHT FAILED${RST}: $ROOT/$1/node_modules is missing."
    echo "  Run:  pnpm install --frozen-lockfile   (in $2)"
    echo "  Gates like lint and ratchets exit 0 without dependencies, so this"
    echo "  script refuses to run rather than report a vacuous pass."
    exit 1
  fi
}
# Preflight on what the JOBS BELOW WILL RUN, not on what the diff touched.
#
# Those are different sets, and the gap produces a spurious FAIL. The contract
# section fires on `backend/` or `packages/api-client/`, and gates 2 and 4 need
# `packages/api-client/node_modules` and `next-app/node_modules` from the ROOT
# install. So a backend-only diff runs them while a preflight keyed to the diff
# never asks for those workspaces — and the failure text reads
# `Cannot find package 'openapi-typescript'`, which looks like a broken import
# in the repo rather than "you did not install". That is expensive for an
# unattended lane: it burns fix attempts hunting a problem that does not exist.
# Found by Lane C, the mirror image of the false-green.
WILL_RUN_FRONTEND=0; WILL_RUN_BACKEND=0; WILL_RUN_CONTRACT=0
grep -qE '^(next-app|packages/api-client)/' <<< "$CHANGED" && WILL_RUN_FRONTEND=1
grep -qE '^backend/'                        <<< "$CHANGED" && WILL_RUN_BACKEND=1
grep -qE '^(backend|packages/api-client)/'  <<< "$CHANGED" && WILL_RUN_CONTRACT=1

if [ "$WILL_RUN_FRONTEND" = 1 ] || [ "$WILL_RUN_CONTRACT" = 1 ]; then
  need_modules next-app "the frontend workspace — \`pnpm install\` at the WORKTREE ROOT"
  need_modules packages/api-client "the same root install (the contract gates generate the client)"
fi
if [ "$WILL_RUN_BACKEND" = 1 ] || [ "$WILL_RUN_CONTRACT" = 1 ]; then
  need_modules backend "backend/ — its own workspace, with its own lockfile"
fi

echo "=== local-ci vs $BASE ==="
echo "$CHANGED" | sed 's/^/    /'
echo

# ---------------------------------------------------------------- frontend
if touched '^(next-app|packages/api-client)/'; then
  RAN_ANY=1
  echo "### Frontend"
  step "frontend: typecheck"     pnpm --dir next-app typecheck
  step "frontend: lint"          pnpm --dir next-app lint
  step "frontend: test:coverage" pnpm --dir next-app test:coverage
  step "frontend: ratchets"      pnpm --dir next-app run ratchets

  # The build is the one step that can OOM this 7 GB host with several lanes
  # running, which is why CI used to own it. flock makes it exclusive: lanes
  # queue instead of competing. Waits up to 30 min for the lock.
  echo "── frontend: build (waiting for the exclusive build lock…)"
  if flock -w 1800 "$BUILD_LOCK" pnpm --dir next-app build > /tmp/lci.build.$$.log 2>&1; then
    RESULTS+=("${GRN}PASS${RST}  frontend: build")
  else
    rc=$?
    if [ $rc -eq 1 ] && ! grep -q . /tmp/lci.build.$$.log; then
      RESULTS+=("${RED}FAIL${RST}  frontend: build (could not acquire lock in 30m)")
    else
      RESULTS+=("${RED}FAIL${RST}  frontend: build")
    fi
    FAILED=1
    echo "${RED}--- build failed; last 40 lines ---${RST}"
    tail -40 /tmp/lci.build.$$.log
    grep -qiE 'heap out of memory|Killed' /tmp/lci.build.$$.log && \
      echo "${YEL}    ^ that is an OOM, not your diff. Re-run; the lock should have prevented it.${RST}"
  fi
  rm -f /tmp/lci.build.$$.log
  echo
fi

# ---------------------------------------------------------------- backend
if touched '^backend/'; then
  RAN_ANY=1
  echo "### Backend"
  step "backend: typecheck" pnpm --dir backend typecheck

  # The backend suite needs its own exclusive lock, for the same reason the Next
  # build does — a different resource, the same arithmetic. Postgres here has
  # max_connections=100 and one vitest run held 30-40 slots until OSO-772 (about
  # 5 since), so three lanes testing at once exhausted the server and every one
  # of them failed on connection errors that looked like flakes. Re-rolling until a quiet window happens to land
  # does not make the gate stricter, it makes it meaningless. Lanes queue.
  echo "── backend: test (waiting for the exclusive backend-test lock…)"
  if flock -w 2400 "$BACKEND_LOCK" pnpm --dir backend test > /tmp/lci.be.$$.log 2>&1; then
    RESULTS+=("${GRN}PASS${RST}  backend: test")
  else
    RESULTS+=("${RED}FAIL${RST}  backend: test")
    FAILED=1
    echo "${RED}--- backend: test failed; last 40 lines ---${RST}"
    tail -40 /tmp/lci.be.$$.log
    grep -qiE 'too many clients|remaining connection slots|ECONNREFUSED' /tmp/lci.be.$$.log && \
      echo "${YEL}    ^ connection exhaustion, not your diff. The lock should prevent it; report it if you see this.${RST}"
  fi
  rm -f /tmp/lci.be.$$.log
  echo
fi

# ---------------------------------------------------------------- contract
if touched '^(backend|packages/api-client)/'; then
  RAN_ANY=1
  echo "### API contract"
  step "contract 1: openapi.json is current" scripts/ci/openapi-check.sh
  step "contract 2: generated client is current" scripts/ci/client-check.sh
  step "contract 4: next-app compiles against the client" pnpm --dir next-app typecheck

  # Gate 3 is the one that matters and it CANNOT run here: oasdiff is not
  # installed and this host has no route to its release archive. Do not
  # pretend otherwise.
  if git diff --quiet "$(git merge-base HEAD "$BASE")"..HEAD -- backend/openapi.json; then
    RESULTS+=("${GRN}n/a ${RST}  contract 3: openapi.json unchanged, nothing to compare")
  elif [ ! -x "$OASDIFF" ]; then
    RESULTS+=("${YEL}UNGATED${RST}  contract 3: oasdiff missing at $OASDIFF")
    UNGATED=1
  else
    step "contract 3: no breaking contract change" scripts/ci/openapi-breaking.sh "$BASE"
  fi
  echo
fi

# ---------------------------------------------------------- experiments
# Both CI workflows run it, so it runs for either workspace — and for a change
# to the checker itself. Not part of ratchets: the prod image runs those
# without scripts/ (next-app/experiments/README.md).
if touched '^(next-app|backend)/|^scripts/check-experiments\.mjs$'; then
  RAN_ANY=1
  echo "### Experiments"
  step "experiment footprints" node scripts/check-experiments.mjs
  echo
fi

# ---------------------------------------------------------------- summary
echo "=== summary ==="
if [ "$RAN_ANY" = 0 ]; then
  # NOT a pass. The branch has changes, but none of them are in a tree any job
  # covers — scripts/, .github/, docs/. Saying "all gates passed" here would be
  # the same vacuous green this script exists to refuse, wearing a third face:
  # the first was no node_modules, the second an empty file list.
  cat <<'MSG'
NO JOBS SELECTED — nothing was checked.

This branch changes only files outside next-app/, backend/ and
packages/api-client/, so no gate applies to it. That is not the same as
passing. Review it by reading it; if it changes tooling that other people's
gates depend on, exercise that tooling directly before you merge.
MSG
  exit 0
fi
printf '%s\n' "${RESULTS[@]}"
echo

if [ "$FAILED" -eq 1 ]; then
  echo "${RED}FAILED — do not merge.${RST}"
  exit 1
fi
if [ "$UNGATED" -eq 1 ]; then
  cat <<'EOF'
UNGATED — this branch changes backend/openapi.json and the breaking-change
gate could not run. Everything else passed.

Do NOT merge it tonight. Push it, leave the PR open and the issue In
Progress, and write a question file naming the wire change and whether you
believe it is breaking. A human runs oasdiff (or reads the diff) in the
morning. See BRIEF.md → "Gate 3 is unavailable".
EOF
  exit 2
fi
echo "${GRN}All gates that can run here passed.${RST}"
exit 0
