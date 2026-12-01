#!/usr/bin/env bash
#
# Redeploy STAGE (stage.theta.dk) to a given commit.
#
# The only deploy script in this repo. It drives stage.theta.dk and nothing
# else; prod is a separate Kubernetes process.
#
#   ./redeploy-stage.sh [commit-ish]        # default: origin/main
#
# Safe to re-run. On any failure before the service restart, the running stage
# is left exactly as it was.
#
# WHERE THIS RUNS. Stage moved off the shared theta box onto its
# own machine on 2026-09-15, because that box is now a development box shared by
# several people and a stage that a developer can knock over is not a stage. The
# checkout path therefore differs per host, which is why STAGE_DIR below is
# derived from this script's own location rather than written out. Nothing else
# in here is host-specific.
#
# WHAT THIS USED TO BE. Until 2026-08-24 this was `redeploy-port-stage.sh` and
# it drove `port.theta.dk`, a second site that existed only so the ported
# TypeScript stack could be run beside the Discourse-backed stage without
# disturbing it. That comparison is over: the port merged (PR #112), production
# cut over to the new backend, and the Discourse stage was retired. There is one
# stage again, so the "port" name is gone from the script, the services, the
# database and the Caddyfile.
set -euo pipefail

# This script is run over ssh and from timers as often as from a terminal, and
# pnpm refuses to recreate node_modules without a TTY — it aborts with
# ERR_PNPM_ABORTED_REMOVE_MODULES_DIR_NO_TTY and the deploy stops at the first
# install step. It only ever wants to recreate the directory when something
# about the store has moved under it, which is rare and entirely legitimate
# (it happened when the stage box's home directory was renamed). Telling pnpm
# it is non-interactive is the documented way through.
export CI="${CI:-true}"

TARGET="${1:-origin/main}"
# The directory this script lives in — NOT a hardcoded path. It was
# /home/theta/theta-stage until stage got its own host, and a literal path
# silently deploys the wrong tree (or none) the first time that changes.
STAGE_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_PORT=4200
FRONTEND_PORT=3000
BASE_URL="https://stage.theta.dk"
BACKEND_SERVICE=theta-stage-backend.service
FRONTEND_SERVICE=theta-stage-nextjs.service
# The background worker: same checkout, same .env, different entrypoint
# (backend/src/worker.ts). Its unit file lives in ~/.config/systemd/user/ and is
# NOT in this repository — the same shape as backend/.env. The unit is recorded
# in theta-internal/port/media-pipeline.md §4.3 so it can be reconstructed.
WORKER_SERVICE=theta-stage-worker.service

cd "$STAGE_DIR"

say() { printf '\n\033[1m==> %s\033[0m\n' "$*"; }

# systemctl --user finds its bus through XDG_RUNTIME_DIR, which an ssh login
# sets and `su -` does not. Needed for the guard below as much as the restarts.
export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"

# THE HOST GUARD — first thing, before anything is fetched, built or migrated.
#
# STAGE_DIR is this script's OWN directory, which is what makes the script
# portable between hosts. It also means that running it from a dev box checkout
# would deploy THAT checkout: detach the developer's branch out from under
# them, run a production build over a tree `next dev` is currently serving, and
# migrate their dev database — and only then fail on `systemctl --user restart
# theta-stage-backend.service`, a unit no dev box has. Every destructive step
# would already have run.
#
# The stage units are what actually distinguishes the stage host, so they are
# what this checks — not the hostname, which anyone can change.
if ! systemctl --user cat "$BACKEND_SERVICE" >/dev/null 2>&1; then
  cat >&2 <<GUARD
FATAL: $BACKEND_SERVICE is not installed on this host ($(hostname)).

This is the STAGE deploy script, and stage has its own machine. Deploy there:

  ssh theta-stage@stage.theta.dk
  cd ~/theta-stage && ./redeploy-stage.sh

If you meant to work on your OWN box, you never need this script — it runs in
watch mode and has no deploy step:

  ./scripts/setup-dev-box.sh <your-hostname>   # first time
  ./scripts/sync-from-stage.sh                 # refresh its data from stage
GUARD
  exit 1
fi

say "Fetching and checking out $TARGET"
git fetch origin --quiet
OLD=$(git rev-parse --short HEAD)
git checkout -q --detach "$TARGET"
NEW=$(git rev-parse --short HEAD)
echo "  $OLD -> $NEW"

# The build identity, computed ONCE so the frontend bundle, the backend's
# build_info.json and the "Om" page all name the same commit and the same
# instant. Without it the site serves version "0.2" and "ukendt", and the only
# way to learn what is running is `git rev-parse` in this directory.
BUILT_AT=$(date -u +'%Y-%m-%dT%H:%M:%SZ')

# The env file is deliberately untracked and per-environment; never clobber it.
if [ ! -f backend/.env ]; then
  echo "FATAL: backend/.env missing. Stage needs its own env:" >&2
  echo "  PORT=$BACKEND_PORT, DATABASE_URL -> theta_stage, COOKIE_SECURE=1" >&2
  echo "  UPLOADS_DRIVER=local, UPLOADS_LOCAL_ROOT=./var/uploads" >&2
  echo "  CORS_ORIGINS=$BASE_URL, THETA_EMAILS_ENABLED=0" >&2
  echo >&2
  echo "The UPLOADS_* pair is easy to miss and costs you every image on the" >&2
  echo "site: without it the store points at an empty ./var/uploads and every" >&2
  echo "avatar, cover and photo 404s, which reads like a media-permissions bug." >&2
  echo "The files came from the Discourse container. COPY them, do not mount:" >&2
  echo "  docker cp app:/var/www/discourse/public/uploads/default \\" >&2
  echo "           backend/var/uploads/            # 30 MB, 284 files" >&2
  echo "The store must be WRITABLE — derived variants (s48/s96) are cached back" >&2
  echo "into it on first request, so a read-only mount 500s every avatar." >&2
  exit 1
fi

# DM ENCRYPTION (theta-internal/runbooks/dm-encryption.md). Stage runs NODE_ENV=production
# with the local key provider, which the backend allows only under
# SENTRY_ENVIRONMENT=stage and with a DM_LOCAL_KEK of its own — without them it
# REFUSES TO BOOT, so a deploy that got past this point would migrate, restart
# and crash-loop. Fatal, unlike the settings below, for that reason.
if ! grep -q '^DM_KEY_PROVIDER=openbao' backend/.env 2>/dev/null \
  && { ! grep -q '^DM_LOCAL_KEK=..*' backend/.env 2>/dev/null \
       || ! grep -q '^SENTRY_ENVIRONMENT=stage' backend/.env 2>/dev/null; }; then
  echo "FATAL: backend/.env needs SENTRY_ENVIRONMENT=stage and stage's own" >&2
  echo "DM_LOCAL_KEK (the backend refuses to boot without them):" >&2
  echo "  DM_KEY_PROVIDER=local" >&2
  echo "  DM_LOCAL_KEK=\$(openssl rand -base64 32)   # ONCE — keep a copy in the" >&2
  echo "                                            # password manager; losing it" >&2
  echo "                                            # loses stage's DMs" >&2
  exit 1
fi

if ! grep -q '^UPLOADS_LOCAL_ROOT=' backend/.env 2>/dev/null; then
  echo "WARNING: backend/.env has no UPLOADS_LOCAL_ROOT — expect every image" >&2
  echo "to 404 once this is deployed. See the note above." >&2
fi

if ! grep -q '^CORS_ORIGINS=..*' backend/.env 2>/dev/null; then
  echo "WARNING: backend/.env has no CORS_ORIGINS — every /api/v1 WRITE from a" >&2
  echo "browser will fail with 403 clientHeaderRequired (\"Anmodningen kommer" >&2
  echo "fra et ukendt sted\"). Reads keep working, which is what makes it" >&2
  echo "confusing. Cause: the origin check compares Origin against the request" >&2
  echo "Host, and behind the Next.js proxy Host is 127.0.0.1:$BACKEND_PORT while" >&2
  echo "Origin is the public hostname — they never agree. Set it to the browser" >&2
  echo "origin:  CORS_ORIGINS=$BASE_URL" >&2
fi

# Video transcoding shells out to ffmpeg (theta-internal/port/media-pipeline.md §4.1).
# A WARNING and not a FATAL, matching this script's house style: a missing .env
# is fatal, a missing SETTING warns, and a missing host package must not refuse
# to deploy an unrelated frontend fix.
if ! command -v ffmpeg >/dev/null 2>&1; then
  echo "WARNING: ffmpeg is not installed on this host. Video uploads will" >&2
  echo "sit at status='processing' forever and the composer will spin — with" >&2
  echo "no error in any log, which is what makes this expensive to find." >&2
  echo "Fix:  sudo apt-get install -y ffmpeg" >&2
fi

# The one that catches the SILENT HALF-SPLIT. THETA_JOBS defaults to 'all', so
# an API process with no setting consumes every queue itself — including
# transcodes, which is ffmpeg beside the event loop, which is the exact thing
# the worker unit exists to prevent. Nothing else reports it: the deploy
# succeeds, the site works, and the split simply did not happen.
if ! grep -q '^THETA_JOBS=enqueue' backend/.env 2>/dev/null; then
  echo "WARNING: backend/.env does not set THETA_JOBS=enqueue. The default is" >&2
  echo "'all', so the API process will consume transcode jobs itself and run" >&2
  echo "ffmpeg beside the event loop — the exact thing the worker unit exists" >&2
  echo "to prevent, and nothing else will tell you it is happening." >&2
  echo "Fix:  add THETA_JOBS=enqueue to backend/.env (the worker unit sets" >&2
  echo "      THETA_JOBS=all for itself, overriding the same file)." >&2
fi

# Stage carries a migrated copy of real user rows, so an accidental send goes to
# real addresses. The backend defaults this OFF, but the check is cheap and the
# failure is not recoverable once the mail has left.
if grep -q '^THETA_EMAILS_ENABLED=1' backend/.env 2>/dev/null; then
  echo "WARNING: THETA_EMAILS_ENABLED=1 on STAGE. The corpus holds real" >&2
  echo "addresses migrated from production. Anything the job runner decides to" >&2
  echo "send goes to real people." >&2
fi

# There are TWO pnpm roots, and both must be installed.
#
# The repo root workspace covers `next-app` + `packages/*` (that is what lets
# next-app import @theta/api-client by name). `backend` is deliberately its OWN
# workspace root — it carries backend/pnpm-workspace.yaml with `packages: []`
# precisely so it keeps its own lockfile and store. Sharing one store put the
# backend's vitest 3 and the frontend's vitest 4 in the same place, jest-dom
# hoisted to the wrong one, and next-app's typecheck broke. See the comments in
# both workspace files.
#
# So: install at the root AND in backend. Installing only at the root leaves
# backend/node_modules empty, because pnpm resolves to the nearest workspace
# root walking up.
if [ -f pnpm-workspace.yaml ]; then
  WORKSPACE=1
  say "Installing the root workspace (next-app + packages/*)"
  pnpm install --frozen-lockfile
else
  WORKSPACE=0
fi

say "Installing backend dependencies (its own workspace root)"
(cd backend && pnpm install --frozen-lockfile)

say "Type-checking backend"
(cd backend && pnpm typecheck)

if [ "$WORKSPACE" = "0" ]; then
  say "Installing frontend dependencies"
  (cd next-app && pnpm install --frozen-lockfile)
fi

# The backend URL is INLINED into the server build (it appears in ~41 build
# files), so a rebuild is mandatory whenever it changes — the env var alone at
# runtime is not enough. `lib/backend-url.ts` is the one place that reads it.
# Memory is the binding constraint on this host.
# `next start` serves out of .next at request time, so a FAILED build leaves the
# RUNNING stage serving a half-written directory. Keep the last good build and
# put it back if the new one does not complete.
say "Snapshotting the current build so a failed one cannot take the stage down"
rm -rf next-app/.next.prev
[ -d next-app/.next ] && cp -a next-app/.next next-app/.next.prev && echo "  saved .next.prev"

# The frontend typecheck is CI's job when — and only when — CI has actually
# seen this commit. `next build` runs a full `tsc` in a worker after the
# Turbopack compile while the main process still holds the module graph, and
# that overlap IS the build's peak: 1694 MB / 27.1 s with it, 1544 MB / 18.0 s
# without (cgroup memory.peak over the whole process tree, arms interleaved,
# n=10 and n=7 on this host). `origin/main` only got to be origin/main by
# passing CI's `typecheck` job, so re-running it here buys nothing. Any other
# commit-ish has had no such gate, so it keeps the typecheck and pays for it.
if [ "$(git rev-parse HEAD)" = "$(git rev-parse origin/main)" ]; then
  SKIP_TYPECHECK=1
  echo "  deploying origin/main (CI-typechecked) — skipping the in-build tsc"
else
  SKIP_TYPECHECK=0
  echo "  deploying $TARGET, which CI has not gated — keeping the in-build tsc"
fi

# There is deliberately NO NODE_OPTIONS=--max-old-space-size here any more. It
# read like a 2 GB cap on the build and was neither a cap nor 2 GB: Node's own
# default heap limit on this 7.7 GB host is 2096 MB, so 2048 tightened nothing,
# and `next build` DELETES --max-old-space-size from the environment of its
# static-generation worker pool on purpose (`isolatedMemory: true` in
# next/dist/build/index.js, "remove --max-old-space-size flag as it can cause
# memory issues") — so it never reached the one-per-CPU fan-out it looked like
# it was limiting. Ten interleaved builds with it and seven without came out at
# the same 1544 MB mean peak, so dropping it costs nothing and stops the line
# from claiming a cap that was never there.
# The browser DSN is inlined at build, so it has to be present HERE, not just in
# the backend's environment. Default to the same DSN backend/.env uses, so one
# line in that file wires both processes; an exported NEXT_PUBLIC_SENTRY_DSN
# still wins. Empty means "off", as everywhere else.
# `tr -d "\"'"` and not `tr -d '"\x27'`: tr has no \xNN escape, so the old set
# was the literal characters " x 2 7. It ate every 2, 7 and x in the DSN and the
# auth token.
STAGE_SENTRY_DSN=$(sed -n 's/^SENTRY_DSN=//p' backend/.env 2>/dev/null | tr -d "\"'" | head -1)
# Source map upload, OFF unless backend/.env carries a token — same shape as the
# DSN above: one line there wires the whole host. Absent, `next build` behaves
# exactly as it did before this line existed.
#
# READ THIS BEFORE PUTTING A TOKEN IN backend/.env. The "+200 MB / +4 s" figure
# in next.config.ts is NOT the cost of turning this on — it was measured with
# upload OFF, and is the cost of the plugin merely being in the build. Setting
# the token additionally makes @sentry/nextjs set `devtool: "hidden-source-map"`
# for the client AND server compilations, run a debug-ID injection pass, and
# upload ~860 files. None of that is in the measurement. On a host where the
# build's 1694 MB peak is already the tightest thing it does, the first deploy
# after adding a token is the one that can OOM — it fails into the BUILD FAILED
# path below and restores .next.prev, so the stage stays up, but do not add the
# token five minutes before you need a deploy to work.
#
# DELIBERATELY NOT `${SENTRY_AUTH_TOKEN:-...}` — the ambient variable does NOT
# win here, unlike the DSN line above. `SENTRY_AUTH_TOKEN` is the exact variable
# `sentry-cli` reads, and this host has a sentry-cli workflow: an operator who
# exports it to run `sentry issue list`, then runs this script in the same
# shell, would upload this private repo's source to Sentry without ever
# deciding to. backend/.env is the only switch. Same for the org and project
# below, which would otherwise redirect the upload to whatever project that
# shell was pointed at.
STAGE_SENTRY_AUTH_TOKEN=$(sed -n 's/^SENTRY_AUTH_TOKEN=//p' backend/.env 2>/dev/null | tr -d "\"'" | head -1)
say "Building frontend against 127.0.0.1:$BACKEND_PORT (this is the slow step)"
if ! (cd next-app \
       && NEXT_SKIP_TYPECHECK="$SKIP_TYPECHECK" \
          NEXT_PUBLIC_API_URL="http://127.0.0.1:$BACKEND_PORT" \
          NEXT_PUBLIC_BUILD_ID="$NEW" \
          NEXT_PUBLIC_BUILD_DATE="$BUILT_AT" \
          NEXT_PUBLIC_SENTRY_DSN="${NEXT_PUBLIC_SENTRY_DSN:-$STAGE_SENTRY_DSN}" \
          NEXT_PUBLIC_SENTRY_ENVIRONMENT="${NEXT_PUBLIC_SENTRY_ENVIRONMENT:-stage}" \
          SENTRY_AUTH_TOKEN="$STAGE_SENTRY_AUTH_TOKEN" \
          SENTRY_ORG=os-data-fmba \
          SENTRY_PROJECT=theta-app \
          NODE_ENV=production \
          pnpm build); then
  echo
  echo "BUILD FAILED — restoring the previous build and leaving the stage as it was." >&2
  if [ -d next-app/.next.prev ]; then
    rm -rf next-app/.next
    mv next-app/.next.prev next-app/.next
    echo "Restored .next from snapshot. The stage is still serving the old build." >&2
  fi
  echo "The database was NOT migrated — migrations run after a successful build," >&2
  echo "precisely so a build failure cannot leave the schema ahead of the code." >&2
  exit 1
fi
rm -rf next-app/.next.prev

# Deliberately AFTER the build, not next to the checkout. The meta route reads
# this file for `GET /api/v1/meta`, and a file written before a build that then
# fails would have the stage claiming a commit it is not running — a lie is
# worse than the `null` it replaces. Untracked, and gitignored so the next
# `git checkout --detach` does not trip over it.
say "Stamping the build ($NEW, $BUILT_AT)"
printf '{"commit": "%s", "built_at": "%s"}\n' "$NEW" "$BUILT_AT" \
  > backend/build_info.json

# Only now, with a build in hand, is it safe to move the schema. Doing this
# earlier means a failed build leaves the database ahead of the running code.
say "Running database migrations"
(cd backend && set -a && . ./.env && set +a && pnpm db:migrate)

say "Restarting services"
systemctl --user restart "$BACKEND_SERVICE"
systemctl --user restart "$FRONTEND_SERVICE"

# The worker runs the SAME checkout, so leaving the old one alive is a split
# brain: the API serves the new code while the job handlers are the previous
# deploy's, against a schema the migrations above have already moved.
#
# Guarded rather than bare, because the unit is not in this repository and may
# not be installed yet. Under `set -e` a bare restart of a missing unit would
# abort the deploy HERE — after the migrations have run — which is the one
# place this script is not safe to abort.
if systemctl --user cat "$WORKER_SERVICE" >/dev/null 2>&1; then
  systemctl --user restart "$WORKER_SERVICE"
else
  echo "WARNING: $WORKER_SERVICE is not installed on this host, so background" >&2
  echo "jobs (push, mail, digest, reminders, transcodes) are being consumed by" >&2
  echo "the API process instead — or by nothing at all, if backend/.env sets" >&2
  echo "THETA_JOBS=enqueue. The unit file is recorded in" >&2
  echo "theta-internal/port/media-pipeline.md §4.3; install it in ~/.config/systemd/user/" >&2
  echo "and 'systemctl --user enable --now $WORKER_SERVICE'." >&2
fi

say "Waiting for health"
for i in $(seq 1 60); do
  code=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$BACKEND_PORT/health" || true)
  [ "$code" = "200" ] && break
  sleep 1
done
curl -s "http://127.0.0.1:$BACKEND_PORT/health"; echo

for i in $(seq 1 60); do
  code=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$FRONTEND_PORT/" || true)
  [ "$code" != "000" ] && break
  sleep 1
done

say "Smoke test through Caddy"
# Two probes, not one: a public route to show the contract is being served, and
# an authenticated route to show the auth hook actually ran. A service with a
# broken session layer answers 200 to both, which is what a single public probe
# would miss.
echo "  $BASE_URL/                     -> $(curl -s -o /dev/null -w '%{http_code}' $BASE_URL/)"
echo "  $BASE_URL/api/v1/meta          -> $(curl -s -o /dev/null -w '%{http_code}' $BASE_URL/api/v1/meta) (200 = contract served)"
echo "  $BASE_URL/api/v1/notifications -> $(curl -s -o /dev/null -w '%{http_code}' $BASE_URL/api/v1/notifications) (401 = auth ran, healthy)"
echo "  $BASE_URL/uploads/             -> $(curl -s -o /dev/null -w '%{http_code}' $BASE_URL/uploads/default/original/1X/nonexistent.png) (404 = the one surviving compat route is mounted)"
# The worker answers no HTTP at all, so the curl probes above are blind to it.
# `is-active` is the whole check; anything but "active" means jobs are queueing
# up with nothing draining them.
echo "  $WORKER_SERVICE  -> $(systemctl --user is-active "$WORKER_SERVICE" 2>/dev/null || true) (active = jobs and transcodes are being consumed)"

# The commit the site REPORTS, not the one this script just checked out. They
# differ whenever a restart silently failed and the old process is still up,
# which every probe above would otherwise pass.
say "Confirming the running build is the one just deployed"
RUNNING=$(curl -s "$BASE_URL/api/v1/meta" | grep -o '"commit":"[^"]*"' | cut -d'"' -f4 || true)
echo "  reported commit: ${RUNNING:-unknown}   expected: $NEW"
[ "$RUNNING" = "$NEW" ] || echo "  WARNING: mismatch — a service may not have restarted." >&2

say "Deployed $NEW. Run the e2e suite to verify:"
echo "  cd $STAGE_DIR/next-app && npx playwright test"
