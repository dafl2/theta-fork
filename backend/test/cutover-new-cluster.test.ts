import postgres from "postgres";
import { afterAll, describe, expect, it } from "vitest";
import { hashToken, mintToken } from "../src/auth/tokens.ts";
import { groupInviteLinkTokenFor, inviteTokenFor } from "../src/modules/auth/tokens.ts";
import { runNewClusterCutover } from "../src/db/cutover.ts";
import { admin, closeFactories, createGroup, createUser, uniq } from "./factories.ts";

afterAll(closeFactories);

describe("runNewClusterCutover", () => {
  it("drops sessions and email tokens, re-keys pending invites and live links, and summarises push UAs", async () => {
    const user = await createUser();
    const group = await createGroup();
    await admin`INSERT INTO sessions (user_id, token_hash, expires_at)
                VALUES (${user.id}, ${"legacy-" + uniq("s")}, now() + interval '1 day')`;
    await admin`INSERT INTO email_tokens (user_id, email, token_hash, scope, expires_at)
                VALUES (${user.id}, ${user.email}, ${"legacy-" + uniq("e")}, 'signup', now() + interval '1 day')`;
    const inviteId = Number((await admin<{ id: number }[]>`
      INSERT INTO invites (group_id, invited_by_id, email, token_hash)
      VALUES (${group.id}, ${user.id}, ${uniq("i") + "@example.test"}, ${"legacy-" + uniq("i")})
      RETURNING id`)[0]!.id);
    const linkId = Number((await admin<{ id: number }[]>`
      INSERT INTO group_invite_links (group_id, created_by_id, token_hash)
      VALUES (${group.id}, ${user.id}, ${"legacy-" + uniq("l")})
      RETURNING id`)[0]!.id);
    await admin`INSERT INTO push_subscriptions (user_id, endpoint, p256dh_key, auth_key, user_agent)
                VALUES (${user.id}, ${"https://push.example.test/" + uniq("p")}, 'k', 'a',
                        'Mozilla/5.0 (X11; Linux x86_64; rv:131.0) Gecko/20100101 Firefox/131.0')`;

    const counts = await runNewClusterCutover(admin);

    expect(counts.sessions).toBeGreaterThanOrEqual(1);
    expect(Number((await admin`SELECT count(*)::int AS n FROM sessions`)[0]!.n)).toBe(0);
    expect(Number((await admin`SELECT count(*)::int AS n FROM email_tokens`)[0]!.n)).toBe(0);
    expect((await admin`SELECT token_hash FROM invites WHERE id = ${inviteId}`)[0]!.token_hash)
      .toBe(hashToken(inviteTokenFor(inviteId)));
    expect((await admin`SELECT token_hash FROM group_invite_links WHERE id = ${linkId}`)[0]!.token_hash)
      .toBe(hashToken(groupInviteLinkTokenFor(linkId)));
    expect((await admin`SELECT user_agent FROM push_subscriptions WHERE user_id = ${user.id}`)[0]!.user_agent)
      .toBe("Firefox / Linux");
  });

  it("is idempotent before traffic — a second run changes nothing, summarised user agents included", async () => {
    await runNewClusterCutover(admin);
    const again = await runNewClusterCutover(admin);
    expect(again.sessions).toBe(0);
    expect(again.emailTokens).toBe(0);
    expect(again.pushSubscriptions).toBe(0);
    const uas = await admin<{ user_agent: string }[]>`
      SELECT user_agent FROM push_subscriptions WHERE user_agent IS NOT NULL`;
    expect(uas.map((r) => r.user_agent)).toContain("Firefox / Linux");
    expect(uas.map((r) => r.user_agent)).not.toContain("Other / Linux");
  });

  it("refuses to run once traffic has started, and leaves live sessions alone", async () => {
    const user = await createUser();
    const live = hashToken(mintToken());
    await admin`INSERT INTO sessions (user_id, token_hash, expires_at)
                VALUES (${user.id}, ${live}, now() + interval '1 day')`;
    await expect(runNewClusterCutover(admin)).rejects.toThrow(/already has live key-ring sessions/);
    const left = await admin`SELECT 1 FROM sessions WHERE token_hash = ${live}`;
    expect(left).toHaveLength(1);
  });

  it("refuses a connection that is not the table owner with BYPASSRLS", async () => {
    const asApp = postgres(process.env.DATABASE_URL!, { max: 1, prepare: false });
    try {
      await expect(runNewClusterCutover(asApp)).rejects.toThrow(/BYPASSRLS/);
    } finally {
      await asApp.end();
    }
  });
});
