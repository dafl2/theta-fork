import type postgres from "postgres";
import { hashToken } from "../auth/tokens.ts";
import { summarizeUserAgent } from "../auth/user-agent.ts";
import { adminClient } from "./client.ts";
import { groupInviteLinkTokenFor, inviteTokenFor } from "../modules/auth/tokens.ts";

/**
 * THE ONE-SHOT DATA STEP OF THE NEW-CLUSTER MOVE (spec Part 4 "hard cut", Part
 * 5 "at migration"). Run once against the restored database, before the new
 * backend takes traffic, with the admin connection.
 *
 * SAFE TO RE-RUN BEFORE TRAFFIC, REFUSED AFTER. A second run before go-live
 * changes nothing (summaries are idempotent). Once the new backend has issued
 * a key-ring session (`token_hash` starting `k<n>.`) the script refuses: a
 * Kubernetes Job retry or an operator re-run would otherwise log everybody
 * out a second time.
 *
 * REFUSES A NON-OWNER CONNECTION. Under RLS the app role sees none of these
 * rows, so the deletes would match nothing and the script would report zeros
 * and "succeed" — leaving every pre-cutover session (full IP and user agent)
 * in place.
 *
 *  - sessions and email tokens: every row is a pre-key-ring hash nothing can
 *    match any more — and they are where the full IPs and user agents live.
 *  - pending invites and live invite links: re-keyed under the active key, so
 *    "copy link" hands out working links. Links already sent are dead.
 *  - push subscriptions: user agent summarised like new rows are.
 */
export async function runNewClusterCutover(sql: postgres.Sql): Promise<{
  sessions: number;
  emailTokens: number;
  invites: number;
  links: number;
  pushSubscriptions: number;
}> {
  return sql.begin(async (tx) => {
    const [role] = await tx<{ bypass: boolean }[]>`
      SELECT (rolsuper OR rolbypassrls) AS bypass FROM pg_roles WHERE rolname = current_user`;
    if (!role?.bypass) {
      throw new Error(
        "cutover: this connection's role does not bypass RLS (BYPASSRLS) — run it with DATABASE_ADMIN_URL (theta_owner)",
      );
    }
    const [live] = await tx<{ n: number }[]>`
      SELECT count(*)::int AS n FROM sessions WHERE token_hash ~ '^k[0-9]+[.]'`;
    if ((live?.n ?? 0) > 0) {
      throw new Error(
        `cutover: the database already has live key-ring sessions (${live!.n}) — the cutover has run and traffic has started; refusing to log everybody out again`,
      );
    }

    const sessions = (await tx`DELETE FROM sessions`).count;
    const emailTokens = (await tx`DELETE FROM email_tokens`).count;

    const invites = await tx<{ id: number }[]>`
      SELECT id FROM invites WHERE accepted_at IS NULL AND declined_at IS NULL`;
    for (const { id } of invites) {
      await tx`UPDATE invites SET token_hash = ${hashToken(inviteTokenFor(Number(id)))}
                WHERE id = ${id}`;
    }

    const links = await tx<{ id: number }[]>`
      SELECT id FROM group_invite_links WHERE revoked_at IS NULL`;
    for (const { id } of links) {
      await tx`UPDATE group_invite_links
                  SET token_hash = ${hashToken(groupInviteLinkTokenFor(Number(id)))}
                WHERE id = ${id}`;
    }

    const subs = await tx<{ id: number; user_agent: string | null }[]>`
      SELECT id, user_agent FROM push_subscriptions WHERE user_agent IS NOT NULL`;
    let pushSubscriptions = 0;
    for (const { id, user_agent } of subs) {
      const summary = summarizeUserAgent(user_agent); // idempotent on summaries
      if (summary === user_agent) continue;
      await tx`UPDATE push_subscriptions SET user_agent = ${summary} WHERE id = ${id}`;
      pushSubscriptions += 1;
    }

    return { sessions, emailTokens, invites: invites.length, links: links.length, pushSubscriptions };
  });
}

/**
 * The Job's entry (`src/db/cutover-main.ts`, like `src/db/migrate.ts`): the
 * owner connection lives in src/db, the one place test/chokepoint.test.ts lets
 * it be opened outside the job queue.
 * DATABASE_ADMIN_URL is required — adminClient() would otherwise fall back to
 * DATABASE_URL, the RLS-bound app role.
 */
export async function runNewClusterCutoverJob(): Promise<Awaited<ReturnType<typeof runNewClusterCutover>>> {
  if (!process.env.DATABASE_ADMIN_URL) {
    throw new Error("cutover: DATABASE_ADMIN_URL (theta_owner) is required");
  }
  const { sql } = adminClient();
  try {
    return await runNewClusterCutover(sql);
  } finally {
    await sql.end();
  }
}
