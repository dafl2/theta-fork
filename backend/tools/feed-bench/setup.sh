#!/usr/bin/env bash
# Build a throwaway, synthetically-populated database for the S1 feed benchmark.
#
#   tools/feed-bench/setup.sh <db-name> <n_posts> [n_groups] [n_users]
#
# The name MUST match theta_bench_* — this script issues DROP DATABASE and the
# same cluster carries discourse_development and theta_port.
set -euo pipefail

DB="${1:?usage: setup.sh <db-name> <n_posts> [n_groups] [n_users]}"
N_POSTS="${2:?n_posts}"
N_GROUPS="${3:-60}"
N_USERS="${4:-5000}"

case "$DB" in
  theta_bench_*) ;;
  *) echo "refusing: database name must start with theta_bench_" >&2; exit 1 ;;
esac

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND="$(cd "$HERE/../.." && pwd)"
PG="docker exec -i theta-postgres"

$PG psql -U discourse -d postgres -X -v ON_ERROR_STOP=1 \
  -c "DROP DATABASE IF EXISTS $DB WITH (FORCE)" \
  -c "CREATE DATABASE $DB OWNER discourse" \
  -c "GRANT CONNECT ON DATABASE $DB TO theta_app" >/dev/null

cd "$BACKEND"
DATABASE_URL="postgres://theta_app:theta_app@127.0.0.1:5432/$DB" \
DATABASE_ADMIN_URL="postgres://theta:theta@127.0.0.1:5432/$DB" \
THETA_MASTER_KEYS="k1:$(printf 'b%.0s' $(seq 32) | base64)" \
  node --experimental-strip-types src/db/migrate.ts

$PG psql -U discourse -d "$DB" -X -q -v ON_ERROR_STOP=1 \
  -v n_posts="$N_POSTS" -v n_groups="$N_GROUPS" -v n_users="$N_USERS" \
  < "$HERE/seed.sql"

$PG psql -U discourse -d "$DB" -X -c \
  "SELECT (SELECT count(*) FROM posts) posts,
          (SELECT count(*) FROM posts WHERE parent_id IS NULL) roots,
          (SELECT count(*) FROM reactions) reactions,
          (SELECT count(*) FROM memberships) memberships,
          (SELECT count(*) FROM posts WHERE author_id = 1) viewer_posts,
          pg_size_pretty(pg_total_relation_size('posts')) posts_size"
