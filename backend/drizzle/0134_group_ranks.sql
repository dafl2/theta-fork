-- ===========================================================================
-- "ANBEFALET": THE STORED HALF OF THE GROUP RANKING (OSO-1430)
-- ===========================================================================
--
-- One row per live group, rewritten every hour by the `theta.group-rank` job
-- (`recomputeGroupRanks`, src/data/groups.ts; weights in
-- src/modules/groups/rank.ts) and once at every scheduling boot, so a
-- fresh deploy does not list an hour on an empty table. The request adds the
-- personal terms on top (`listGroupsPage`, `sort=recommended`); a group with
-- no row yet ranks with a global score of 0.
-- Spec: theta-internal/plans/superpowers/specs/2026-11-05-group-ranking.md.
--
-- `global_score` is `numeric(12,6)`, not a float: the score a request builds
-- from it travels in the cursor as TEXT (sealed, so no caller can read it) and
-- comes back as a keyset bound, and a float that does not round-trip through
-- text is a page boundary between two rows.
--
-- WRITTEN BY THE JOB ONLY. The job runs on the BYPASSRLS admin connection;
-- `theta_app` keeps SELECT and nothing else, so no request can write a rank.
--
-- RLS: the LISTED rule (`groupListed` in src/db/visibility.ts). A row is
-- counts and area tokens — a count is not a person — but a Skjult group's row
-- says that group exists and how lively it is, so a stranger does not see it.
-- The listing applies the same predicate itself; this is the backstop.
--
-- Expand-only: a new table the previous build never reads.

CREATE TABLE IF NOT EXISTS "group_ranks" (
	"group_id" bigint NOT NULL,
	"members" integer NOT NULL,
	"active_people" integer NOT NULL,
	"joins" integer NOT NULL,
	"last_post_at" timestamp with time zone,
	"areas" text[] NOT NULL,
	"global_score" numeric(12, 6) NOT NULL,
	"computed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "group_ranks_pkey" PRIMARY KEY ("group_id")
);
--> statement-breakpoint
ALTER TABLE "group_ranks" DROP CONSTRAINT IF EXISTS "group_ranks_group_id_fkey";
--> statement-breakpoint
ALTER TABLE "group_ranks" ADD CONSTRAINT "group_ranks_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE group_ranks ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE group_ranks FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS group_ranks_select ON group_ranks;
--> statement-breakpoint
CREATE POLICY group_ranks_select ON group_ranks FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM groups g
     WHERE g.id = group_ranks.group_id
       AND g.deleted_at IS NULL
       AND (g.privacy_level <> 'secret_group' OR app_is_effective_member(g.id))
  ));
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'theta_app') THEN
    EXECUTE 'REVOKE INSERT, UPDATE, DELETE ON group_ranks FROM theta_app';
    EXECUTE 'GRANT SELECT ON group_ranks TO theta_app';
  END IF;
END $$;
