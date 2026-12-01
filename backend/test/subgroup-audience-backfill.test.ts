import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { admin, closeFactories, createGroup, createMembership, createPost, createUser, uniq } from "./factories.ts";
import { seedEvent } from "./events-fixtures.ts";

/**
 * THE D5 BACKFILL — drizzle/0137, OSO-1452.
 *
 * Existing sub-groups become members-only only when that changes nothing for
 * anybody outside the parent (plan P6): (a) no non-bot active, pending or
 * invited row of a non-member, (b) no live public post or event, (c) no open
 * email invitation to a non-member or to an address with no account. The rest
 * stay open for their admins to flip.
 *
 * No code path covers a migration that runs once on deploy, so this runs the
 * MIGRATION'S OWN STATEMENTS, read off disk, against one sub-group per shape
 * (the technique of test/emoji-url-backfill.test.ts). Each file starts on an
 * empty database (test/setup-file.ts), so the UPDATE sees only these rows.
 */

afterAll(async () => {
  await closeFactories();
});

async function runBackfill(): Promise<void> {
  const file = join(import.meta.dirname, "../drizzle/0137_subgroup_audience_backfill.sql");
  for (const statement of (await readFile(file, "utf8")).split("--> statement-breakpoint")) {
    await admin.unsafe(statement);
  }
}

async function audienceOf(id: number): Promise<string> {
  const [row] = await admin<{ audience: string }[]>`SELECT audience FROM groups WHERE id = ${id}`;
  return row!.audience;
}

describe("drizzle/0137: only clean sub-groups become members-only", () => {
  it("flips the clean and the bot-only ones, and leaves every other shape open", async () => {
    const parent = await createGroup({ name: uniq("Overgruppe") });
    const insider = await createUser();
    await createMembership(insider.id, parent.id);
    const outsider = await createUser();
    const bot = await createUser({ isBot: true });
    const sub = (name: string) => createGroup({ name: uniq(name), parentId: parent.id, audience: "open" });

    const clean = await sub("Ren");
    await createMembership(insider.id, clean.id);
    // A members-only post is not public content.
    await createPost({ groupId: clean.id, authorId: insider.id, bodyRaw: "Kun for os" });

    const botOnly = await sub("Bot");
    await createMembership(insider.id, botOnly.id);
    await createMembership(bot.id, botOnly.id);

    const outsideMember = await sub("Udenfor");
    await createMembership(outsider.id, outsideMember.id);

    const outsidePending = await sub("Ansøger");
    await createMembership(outsider.id, outsidePending.id, { status: "pending" });

    const outsideInvited = await sub("Inviteret");
    await createMembership(outsider.id, outsideInvited.id, { status: "invited" });

    const publicPost = await sub("Offentligt opslag");
    const postId = await createPost({ groupId: publicPost.id, authorId: insider.id, bodyRaw: "For alle" });
    await admin`UPDATE posts SET is_public = true WHERE id = ${postId}`;

    // A public post in a group that has turned public posts off is not public (0081).
    const publicPostOff = await sub("Slået fra");
    const offId = await createPost({ groupId: publicPostOff.id, authorId: insider.id, bodyRaw: "Ikke længere for alle" });
    await admin`UPDATE posts SET is_public = true WHERE id = ${offId}`;
    await admin`UPDATE groups SET allow_public_posts = false WHERE id = ${publicPostOff.id}`;

    const publicEvent = await sub("Offentlig begivenhed");
    const event = await seedEvent({ authorId: insider.id, groupIds: [publicEvent.id] });
    await admin`UPDATE events SET is_public = true WHERE id = ${event.id}`;

    const inviteNoAccount = await sub("Invitation uden konto");
    await admin`INSERT INTO invites (group_id, invited_by_id, email, token_hash)
                VALUES (${inviteNoAccount.id}, ${insider.id}, ${`${uniq("ingen")}@example.test`}, ${randomUUID()})`;

    // An invitation to a parent member, and a declined one to an outsider, keep it clean.
    const inviteInsider = await sub("Invitation indenfor");
    await admin`INSERT INTO invites (group_id, invited_by_id, email, token_hash, user_id)
                VALUES (${inviteInsider.id}, ${insider.id}, ${insider.email}, ${randomUUID()}, ${insider.id})`;
    await admin`INSERT INTO invites (group_id, invited_by_id, email, token_hash, user_id, declined_at)
                VALUES (${inviteInsider.id}, ${insider.id}, ${outsider.email}, ${randomUUID()}, ${outsider.id}, now())`;

    const deleted = await sub("Slettet");
    await admin`UPDATE groups SET deleted_at = now() WHERE id = ${deleted.id}`;

    await runBackfill();

    expect(await audienceOf(clean.id)).toBe("members_only");
    expect(await audienceOf(botOnly.id)).toBe("members_only");
    expect(await audienceOf(publicPostOff.id)).toBe("members_only");
    expect(await audienceOf(inviteInsider.id)).toBe("members_only");
    for (const g of [outsideMember, outsidePending, outsideInvited, publicPost, publicEvent, inviteNoAccount, deleted]) {
      expect(await audienceOf(g.id), g.name).toBe("open");
    }
    // A top-level group is never touched (audience means nothing there, P1).
    expect(await audienceOf(parent.id)).toBe("open");

    // Nothing was removed, refused or un-published.
    const [rows] = await admin<{ n: number }[]>`
      SELECT count(*)::int AS n FROM memberships WHERE user_id = ${outsider.id} AND status IN ('active', 'pending', 'invited')`;
    expect(rows!.n).toBe(3);
    const [bots] = await admin<{ n: number }[]>`
      SELECT count(*)::int AS n FROM memberships WHERE user_id = ${bot.id} AND group_id = ${botOnly.id} AND status = 'active'`;
    expect(bots!.n).toBe(1);

    // Running it again changes nothing (a re-run deploy is harmless).
    await runBackfill();
    expect(await audienceOf(outsideMember.id)).toBe("open");
    expect(await audienceOf(clean.id)).toBe("members_only");
  });
});
