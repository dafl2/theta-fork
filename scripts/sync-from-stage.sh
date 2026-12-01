#!/usr/bin/env bash
#
# Refresh THIS development box's database and media from stage.
#
#   ./scripts/sync-from-stage.sh
#
# Stage carries the corpus migrated from production — ~100k users, ~7.7k posts,
# real groups, real media. Developing against an empty database means every
# list is empty, every fixture is hand-made, and the queries that only get slow
# at real cardinality never get slow. So: copy it down.
#
# WHAT IS ACTUALLY IN THE CORPUS, measured rather than assumed (2026-09-15):
# the email addresses are already anonymised — 100922 of 100961 users carry
# `@example.invalid`, a leftover of the ETL that migrated them. Only 31 are
# real addresses, and they are the team's own plus a handful of external
# testers.
#
# The NAMES are not anonymised: 11975 distinct first names, and they read like
# the real people they are. Neither is the content — posts, messages and
# uploads are what members actually wrote and uploaded. So this is still
# personal data, just not a bulk address list, and copying it here is a
# deliberate choice: it lives on a machine whose backups, disk encryption and
# access list are whatever you made them, and it will still be here in six
# months. --scrub-emails rewrites names and addresses to synthetic values and
# keeps every row, which is the better default for anyone who is not actively
# debugging a specific real account. It does NOT touch post or message bodies;
# scrubbing those would leave you with a corpus that is no longer worth having.
#
# WHAT THIS DELIBERATELY DOES NOT COPY, and why it is not a nicety.
# A straight restore of stage brings four things that reach real people from
# your laptop the moment a worker starts:
#
#   - pgboss.job — stage had 6381 jobs queued the day this was written. Your
#     worker would drain them: push, mail, digests, reminders. To real members.
#   - pgboss.schedule — recurring jobs, which re-arm themselves.
#   - push_subscriptions / expo_push_subscriptions — real devices. A push from
#     a dev box is indistinguishable, on the phone, from a real one.
#   - sessions / email_tokens — live session tokens and live password-reset
#     tokens for real accounts, replicated onto every box that runs this.
#
# These are emptied after the restore, and so are the stored answers of
# idempotent POSTs (`idempotency_keys`), which hold copies of direct messages.
# --keep-live-state turns the emptying off; there is no good reason to pass it
# on a dev box.
#
# Everything you actually wanted — users, groups, posts, reactions, uploads —
# is untouched. DIRECT MESSAGES ARE NOT: stage seals them under its own
# DM_LOCAL_KEK, which this box does not have, so after the migrations every
# DM text is replaced by "[krypteret besked]" under a fresh local key
# (`pnpm dm:placeholder`). Stage DMs never land on a developer machine.
#
# It is read-only against stage: a pg_dump and an rsync pull, nothing written.
set -euo pipefail

REPO_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
STAGE_HOST="${THETA_STAGE_SSH:-theta-stage@stage.theta.dk}"
STAGE_DIR="~/theta-stage"
SCRUB_EMAILS=0
KEEP_LIVE_STATE=0
VIDEO_LOCAL=0
ASSUME_YES=0
DB_NAME=""

usage() {
  cat <<'USAGE'
usage: scripts/sync-from-stage.sh [options]

  --from USER@HOST    Stage host (default: $THETA_STAGE_SSH, else theta-stage@stage.theta.dk)
  --db NAME           Target database (default: whatever backend/.env points at)
  --scrub-emails      Rewrite user emails and names to synthetic values after
                      restoring. Same row count, same shape, no personal data.
  --keep-live-state   Do NOT empty the job queue, push subscriptions, sessions
                      and email tokens. Read the header before using this.
  --video-local       Send NEW video uploads through local ffmpeg instead of
                      Bunny (VIDEO_HOST=local). Off by default: dev boxes use
                      Bunny, so nobody transcodes 1080p on their own machine.
  --yes               Do not ask for confirmation.
USAGE
}

while [ $# -gt 0 ]; do
  case "$1" in
    -h|--help) usage; exit 0 ;;
    --from) STAGE_HOST="${2:?--from needs user@host}"; shift 2 ;;
    --db) DB_NAME="${2:?--db needs a name}"; shift 2 ;;
    --scrub-emails) SCRUB_EMAILS=1; shift ;;
    --keep-live-state) KEEP_LIVE_STATE=1; shift ;;
    --video-local) VIDEO_LOCAL=1; shift ;;
    --yes|-y) ASSUME_YES=1; shift ;;
    *) echo "unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
done

say()  { printf '\n\033[1m==> %s\033[0m\n' "$*"; }
warn() { printf '\033[33mWARNING: %s\033[0m\n' "$*" >&2; }
die()  { printf '\033[31mFATAL: %s\033[0m\n' "$*" >&2; exit 1; }

cd "$REPO_DIR"
[ -f backend/.env ] || die "backend/.env is missing. Run scripts/setup-dev-box.sh first."

# `systemctl --user` finds its bus through XDG_RUNTIME_DIR, which an ssh login
# as yourself sets and `su - someone` from root does not. Unset, every
# systemctl --user call below fails quietly: the services are never stopped for
# the database swap, and never restarted to pick up the new backend/.env — so
# the box keeps serving the old config against a freshly rebuilt database. Same
# trap as setup-dev-box.sh, and just as invisible.
export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"

# Strips surrounding quotes. NOT `tr -d '"\x27'`: tr has no \xNN escape, so
# that set is the literal characters " x 2 7 — it silently deleted every 2, 7
# and x from every value read here, including DATABASE_URL and the
# THETA_EMAILS_ENABLED guard.
env_get() { sed -n "s/^$1=//p" backend/.env | tr -d "\"'" | head -1; }

[ -n "$DB_NAME" ] || DB_NAME="$(env_get DATABASE_URL | sed -E 's#.*/([^/?]+).*#\1#')"
[ -n "$DB_NAME" ] || die "could not work out the target database from backend/.env."

# ---------------------------------------------------------------- guards
# The one that matters most. Every address in this dump is real, so a box that
# is allowed to send mail turns a data copy into an incident the moment any
# job runner wakes up. The backend defaults this off; the check is cheap and
# the failure is not recoverable once the mail has left.
if [ "$(env_get THETA_EMAILS_ENABLED)" != "0" ]; then
  die "THETA_EMAILS_ENABLED is not 0 in backend/.env.
       Refusing to copy ~100k real email addresses onto a box that can send to
       them. Set THETA_EMAILS_ENABLED=0 and re-run."
fi

# Running this ON stage would restore stage from itself and empty its job
# queue as a parting gift.
case "$(hostname)" in
  theta-stage|*stage*) die "this looks like the stage host ($(hostname)). This script is for DEV boxes." ;;
esac
if [ "$DB_NAME" = "theta_stage" ]; then
  warn "target database is literally 'theta_stage'. On a box that used to run
         stage that is the retained rollback copy, not your dev database."
fi

# pnpm and node come from nvm, which is loaded by ~/.bashrc — and .bashrc only
# runs for an interactive shell. Over `su - someone -c ...`, from cron, or from
# any provisioning tool, neither is on PATH. This is checked HERE, in preflight,
# and not where it is first used: `pnpm db:migrate` runs after the database has
# been dropped, rebuilt and repopulated, so discovering it there leaves the box
# with a restored database, no migrations and the services still down.
if ! command -v pnpm >/dev/null 2>&1; then
  export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
  # shellcheck disable=SC1091
  [ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh" >/dev/null 2>&1 || true
fi
command -v pnpm >/dev/null 2>&1 || die "pnpm is not on PATH, and nvm did not provide it.
       Nothing has been changed. Either run this from a login shell, or:
         export PATH=\"\$HOME/.nvm/versions/node/v22.22.0/bin:\$PATH\""

# Two different problems wear the same "cannot ssh" symptom, and the fix for
# one is useless advice for the other. A fresh box has no keypair at all — only
# an authorized_keys for getting IN — so telling its owner to get their public
# key added names a file they do not have.
if ! ssh -o BatchMode=yes -o ConnectTimeout=10 "$STAGE_HOST" true 2>/dev/null; then
  PUBKEY="$(ls "$HOME"/.ssh/id_*.pub 2>/dev/null | head -1)"
  if [ -n "$PUBKEY" ]; then
    die "cannot ssh to $STAGE_HOST.

       This box has a key, but stage does not accept it yet. Send this line to
       whoever administers stage, and ask for it in theta-stage's
       ~/.ssh/authorized_keys:

         $(cat "$PUBKEY")

       Nothing else is needed — this script only ever reads from stage."
  else
    die "cannot ssh to $STAGE_HOST, and this box has no ssh key to offer.
       ~/.ssh holds an authorized_keys (which is how you get IN) but no
       id_*.pub (which is how you get OUT).

       Make one, then send the public half on:

         ssh-keygen -t ed25519 -N '' -f ~/.ssh/id_ed25519
         cat ~/.ssh/id_ed25519.pub

       It goes in theta-stage's ~/.ssh/authorized_keys, and whoever
       administers stage has to put it there. This script only ever reads."
  fi
fi

say "About to replace the local database '$DB_NAME'"
cat <<SUMMARY
  source        $STAGE_HOST ($STAGE_DIR)
  target        $DB_NAME on this box, DROPPED and recreated
  media         backend/var/uploads, rsynced (deletes local extras)
  emails        $([ "$SCRUB_EMAILS" = 1 ] && echo "scrubbed to synthetic values" || echo "REAL — copied as they are")
  DMs           replaced by "[krypteret besked]" (stage's keys do not open here)
  live state    $([ "$KEEP_LIVE_STATE" = 1 ] && echo "KEPT (queue, push, sessions, tokens)" || echo "emptied (queue, push, sessions, tokens)")
SUMMARY
if [ "$ASSUME_YES" = "0" ]; then
  printf '\nType the database name to confirm: '
  read -r reply
  [ "$reply" = "$DB_NAME" ] || die "not confirmed."
fi

# ---------------------------------------------------------------- dump
DUMP="$(mktemp -t theta-stage-XXXXXX.dump)"
trap 'rm -f "$DUMP"' EXIT

say "Dumping $STAGE_HOST (read-only)"
# Custom format, owners and ACLs kept: the grants to theta_app are what make RLS
# a backstop rather than decoration, and --no-acl would silently drop them.
ssh -o BatchMode=yes "$STAGE_HOST" \
  "docker exec theta-postgres pg_dump -U discourse -Fc theta_stage" > "$DUMP"
[ -s "$DUMP" ] || die "the dump came back empty."
echo "  $(du -h "$DUMP" | cut -f1)"

# ---------------------------------------------------------------- restore
say "Stopping local services so the database can be dropped"
STOPPED=""
for u in theta-dev-backend theta-dev-worker theta-dev-nextjs; do
  if systemctl --user is-active "$u.service" >/dev/null 2>&1; then
    systemctl --user stop "$u.service"; STOPPED="$STOPPED $u"
  fi
done
echo "  stopped:${STOPPED:- nothing}"

say "Recreating $DB_NAME"
docker exec theta-postgres psql -U discourse -d postgres -v ON_ERROR_STOP=1 -c \
  "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname='$DB_NAME' AND pid <> pg_backend_pid();" >/dev/null
docker exec theta-postgres psql -U discourse -d postgres -v ON_ERROR_STOP=1 \
  -c "DROP DATABASE IF EXISTS \"$DB_NAME\";" -c "CREATE DATABASE \"$DB_NAME\" OWNER discourse;" >/dev/null
# theta_app must exist BEFORE the restore, or the dump's grants to it fail.
docker exec theta-postgres psql -U discourse -d postgres -v ON_ERROR_STOP=1 -c \
  "DO \$\$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='theta_app') THEN CREATE ROLE theta_app LOGIN PASSWORD 'theta_app'; END IF; END \$\$;" >/dev/null

say "Restoring"
docker cp "$DUMP" theta-postgres:/tmp/sync.dump >/dev/null
docker exec theta-postgres pg_restore -U discourse -d "$DB_NAME" --exit-on-error /tmp/sync.dump
docker exec theta-postgres rm -f /tmp/sync.dump

# -i is LOAD-BEARING. Without it `docker exec` does not attach stdin, so a
# heredoc piped into this function never reaches psql at all: psql sees an
# empty input, does nothing, and exits 0. The first version of this script
# lacked it, and the entire "empty everything that reaches a real person" block
# below was a silent no-op that reported success — push subscriptions, live
# sessions and password-reset tokens all survived a run that said it had
# cleared them. Any psql call here that takes SQL on stdin needs it.
psql_db() { docker exec -i theta-postgres psql -U discourse -d "$DB_NAME" -At -v ON_ERROR_STOP=1 "$@"; }

# ---------------------------------------------------------------- neutralise
if [ "$KEEP_LIVE_STATE" = "0" ]; then
  say "Emptying everything that would reach a real person from this box"
  # Measured before AND after, never asserted. The first version printed a
  # hardcoded "-> 0" next to a real "before" count, so a block that had done
  # nothing at all still rendered as a clean sweep.
  count_of() { psql_db -c "SELECT count(*) FROM $1" 2>/dev/null || echo "n/a"; }
  TARGETS="pgboss.job pgboss.schedule push_subscriptions expo_push_subscriptions sessions email_tokens pending_notification_emails idempotency_keys"
  for t in $TARGETS; do eval "before_${t//./_}=\$(count_of "$t")"; done

  psql_db <<'SQL' >/dev/null
TRUNCATE pgboss.job;
TRUNCATE pgboss.schedule;
TRUNCATE push_subscriptions;
TRUNCATE expo_push_subscriptions;
TRUNCATE sessions;
TRUNCATE email_tokens;
TRUNCATE pending_notification_emails;
TRUNCATE idempotency_keys;
SQL

  failed=""
  for t in $TARGETS; do
    var="before_${t//./_}"; before="${!var}"; after="$(count_of "$t")"
    printf '  %-28s %s -> %s\n' "$t" "$before" "$after"
    [ "$after" = "0" ] || [ "$after" = "n/a" ] || failed="$failed $t"
  done
  [ -z "$failed" ] || die "these tables are NOT empty after the sweep:$failed
       Something that can reach real people survived. Do not start the worker."
else
  warn "--keep-live-state: the job queue, push subscriptions, sessions and
         password-reset tokens are intact. Do not start the worker unless you
         have understood what it will send."
fi

# ---------------------------------------------------------------- media
say "Syncing media"
mkdir -p backend/var/uploads
rsync -az --delete --info=stats2 \
  "$STAGE_HOST:$STAGE_DIR/backend/var/uploads/" backend/var/uploads/ | tail -3
echo "  $(find backend/var/uploads -type f | wc -l) files, $(du -sh backend/var/uploads | cut -f1)"
# Video does not live in Postgres or on disk: the files are in Bunny Stream and
# only the ids are in `uploads`. Images, avatars and covers are all local and
# all came across above; the keys that make the videos playable come next.

say "Bunny settings"
# All five keys, because VIDEO_HOST=bunny refuses to boot without them and
# playback of existing host=bunny rows needs them either way.
#
# VIDEO_HOST=bunny ON DEV BOXES, deliberately. The bytes go straight from the
# browser to Bunny over TUS and never touch this machine, so nobody is running
# ffmpeg on a 1080p phone video on their own box.
#
# This does put every dev box behind stage's library (750136), which
# theta-internal/port/bunny-rollout.md warns about — but the warning is about the
# WEBHOOK, and the webhook is not what settles an upload here:
#
#   - The library's webhook points at stage. A video uploaded from a dev box
#     notifies stage, which looks the guid up, finds nothing, logs the event
#     and returns 200. Harmless — see routes/webhooks/bunny.ts.
#   - This box settles its own rows with `runBunnySweepJob`, which polls Bunny
#     for every host=bunny row still processing and applies THE SAME mapping
#     the webhook does. No webhook required.
#   - The thirty-minute stuck-upload sweep that would otherwise fail them is
#     scoped `eq(uploads.host, "local")` — "LOCAL ROWS ONLY (OSO-652)" — so a
#     Bunny row is never failed by a clock, only by Bunny's own answer.
#
# The cost is that settling is poll-paced rather than instant, and that dev
# videos accumulate in stage's library alongside stage's own.
BUNNY_KEYS="BUNNY_LIBRARY_ID BUNNY_STREAM_API_KEY BUNNY_READONLY_API_KEY BUNNY_CDN_HOST BUNNY_TOKEN_KEY UPLOADS_MAX_VIDEO_SIZE_KB"

set_env() { # key value — replaces in place or appends; never echoes the value
  awk -v k="$1" -v v="$2" 'index($0, k "=") == 1 { print k "=" v; found=1; next } { print }
       END { if (!found) print k "=" v }' backend/.env > backend/.env.new
  mv backend/.env.new backend/.env
}

STAGE_ENV="$(ssh -o BatchMode=yes "$STAGE_HOST" "grep -E '^($(echo $BUNNY_KEYS | tr ' ' '|'))=' $STAGE_DIR/backend/.env" || true)"
ported=0
for k in $BUNNY_KEYS; do
  line="$(printf '%s\n' "$STAGE_ENV" | grep "^$k=" | head -1 || true)"
  [ -n "$line" ] || continue
  set_env "$k" "${line#*=}"
  ported=$((ported + 1))
done
chmod 600 backend/.env
echo "  ported $ported of 6 Bunny settings from stage (values not shown)"

if [ "$VIDEO_LOCAL" = "1" ]; then
  set_env VIDEO_HOST local
  echo "  VIDEO_HOST=local (--video-local) — new uploads transcode here with ffmpeg"
else
  if [ "$ported" -lt 6 ]; then
    die "only $ported of 6 Bunny settings came across, and VIDEO_HOST=bunny
       refuses to boot without all five keys. Fix stage's backend/.env, or
       re-run with --video-local."
  fi
  set_env VIDEO_HOST bunny
  echo "  VIDEO_HOST=bunny — uploads go straight to Bunny, no local transcoding"
  echo "  (settled by runBunnySweepJob polling Bunny, not by the webhook, which"
  echo "   belongs to stage; see the note in this script)"
fi

say "Migrating (your tree may be ahead of stage)"
(cd backend && set -a && . ./.env && set +a && pnpm db:migrate 2>&1 | tail -3)

# DELIBERATELY AFTER THE MIGRATIONS. A migration is allowed to seed accounts,
# and one that runs after a scrub would put real values back into a database
# this script has just promised contains none.
if [ "$SCRUB_EMAILS" = "1" ]; then
  say "Scrubbing personal data"
  # `name` is a GENERATED column derived from first_name/last_name — assigning
  # to it fails the whole statement with "can only be updated to DEFAULT", and
  # the first version of this script did exactly that: the UPDATE errored, the
  # run reported a row count it had taken from a separate SELECT, and 39 real
  # addresses stayed in a database reported as scrubbed. Hence both the
  # first_name/last_name spelling and the verification below.
  #
  # .invalid is reserved by RFC 2606 and can never resolve, so a scrubbed row
  # cannot reach anybody even if something does try to send.
  affected=$(psql_db -c "WITH s AS (
      UPDATE users SET
        email      = 'user' || id || '@example.invalid',
        first_name = 'Bruger',
        last_name  = id::text
      RETURNING 1)
    SELECT count(*) FROM s;")
  echo "  rewrote $affected users"
  left=$(psql_db -c "SELECT count(*) FROM users WHERE email NOT LIKE '%@example.invalid';")
  [ "$left" = "0" ] || die "scrub incomplete: $left users still hold a non-synthetic address.
       The database is NOT safe to treat as scrubbed. Investigate before using it."
  echo "  verified: 0 users hold a non-synthetic address"
fi

# DELIBERATELY AFTER THE MIGRATIONS, for the same reason as the scrub: it needs
# `conversations.dek_wrapped` (drizzle/0092). Unconditional — there is no flag
# that copies stage's DMs, because this box could not open them anyway. It
# refuses unless this box's backend/.env leaves DM_KEY_PROVIDER at `local` and
# NODE_ENV short of production.
say "Replacing direct messages with a placeholder"
(cd backend && set -a && . ./.env && set +a && pnpm dm:placeholder 2>&1 | tail -2)

# Every installed unit, not just the ones this run stopped.
#
# Restoring only what we stopped sounds tidy and is wrong twice over. A run
# that fails midway — say, no pnpm on PATH — leaves the services down; the next
# run then finds nothing running, records an empty list, and finishes without
# ever starting them, so a "successful" sync ends with the box serving 502.
# That is exactly what happened on the first box this was used on. And this
# script rewrites backend/.env with stage's Bunny keys, which the units read
# through EnvironmentFile — so they have to be restarted for the sync to mean
# anything, whatever state they were in when it began.
say "Restarting"
for u in theta-dev-backend theta-dev-worker theta-dev-nextjs; do
  systemctl --user cat "$u.service" >/dev/null 2>&1 || continue
  systemctl --user restart "$u.service" 2>/dev/null || warn "could not restart $u.service"
  printf '  %-20s %s\n' "$u" "$(systemctl --user is-active "$u.service")"
done

say "Done"
printf '  users %s   groups %s   posts %s   uploads %s\n' \
  "$(psql_db -c 'SELECT count(*) FROM users')" \
  "$(psql_db -c 'SELECT count(*) FROM groups')" \
  "$(psql_db -c 'SELECT count(*) FROM posts')" \
  "$(psql_db -c 'SELECT count(*) FROM uploads')"
if [ "$SCRUB_EMAILS" = "0" ]; then
  echo
  warn "This box now holds real members' names and email addresses. Treat it
         accordingly, and delete the database when you no longer need it."
fi
