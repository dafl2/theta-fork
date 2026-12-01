import { afterAll, describe, expect, it } from "vitest";
import { withData } from "../src/data/context.ts";
import { joinParentChain, missingParents } from "../src/modules/groups/parent-chain.ts";
import { NOTIFICATION_TYPES } from "../src/modules/notifications/types.ts";
import { admin, closeFactories, createGroup, createMembership, createUser } from "./factories.ts";

/**
 * OSO-1495 (D9 revised): an invitation to a members-only sub-group also joins
 * the parents it requires, written top-down so the parent guard
 * (`memberships_enforce_parent`) sees each level before the next.
 */

afterAll(async () => {
  await closeFactories();
});

/** A > C > G, with C and G members-only unless told otherwise. */
async function tree(opts: { c?: "open" | "members_only" } = {}) {
  const a = await createGroup({ privacyLevel: "private_group" });
  const c = await createGroup({ privacyLevel: "private_group", parentId: a.id, audience: opts.c ?? "members_only" });
  const g = await createGroup({ privacyLevel: "secret_group", parentId: c.id, audience: "members_only" });
  return { a, c, g };
}

async function row(userId: number, groupId: number) {
  const [r] = await admin<{ status: string; via_group_id: string | null; invited_by_id: string | null; application_answers: unknown }[]>`
    SELECT status, via_group_id, invited_by_id, application_answers FROM memberships
     WHERE user_id = ${userId} AND group_id = ${groupId}`;
  return r ? { ...r, via_group_id: r.via_group_id == null ? null : Number(r.via_group_id), invited_by_id: r.invited_by_id == null ? null : Number(r.invited_by_id) } : null;
}

const as = <T>(userId: number, fn: Parameters<typeof withData<T>>[1]) => withData({ id: userId, isStaff: false }, fn);

describe("joinParentChain", () => {
  it("joins A then C for an invite to G, both active, both tagged via G", async () => {
    const { a, c, g } = await tree();
    const inviter = await createUser();
    const invitee = await createUser();
    const joined = await as(invitee.id, (ctx) => joinParentChain(ctx, { groupId: g.id, userId: invitee.id, invitedById: inviter.id }));
    expect(joined).toEqual([
      { id: a.id, slug: String(a.id), name: a.name },
      { id: c.id, slug: String(c.id), name: c.name },
    ]);
    for (const id of [a.id, c.id]) {
      expect(await row(invitee.id, id)).toMatchObject({ status: "active", via_group_id: g.id, invited_by_id: inviter.id });
    }
    // The guard now admits G itself.
    await createMembership(invitee.id, g.id);
  });

  it("stops at an open level: C open means only C", async () => {
    const { a, c, g } = await tree({ c: "open" });
    const invitee = await createUser();
    const joined = await as(invitee.id, (ctx) => joinParentChain(ctx, { groupId: g.id, userId: invitee.id, invitedById: null }));
    expect(joined.map((j) => j.id)).toEqual([c.id]);
    expect(await row(invitee.id, a.id)).toBeNull();
  });

  it("activates a pending row in A and keeps its answers", async () => {
    const { a, g } = await tree();
    const invitee = await createUser();
    await createMembership(invitee.id, a.id, { status: "pending" });
    await admin`UPDATE memberships SET application_answers = ${admin.json({ "Hvor bor du?": "Horne" })} WHERE user_id = ${invitee.id} AND group_id = ${a.id}`;
    await as(invitee.id, (ctx) => joinParentChain(ctx, { groupId: g.id, userId: invitee.id, invitedById: null }));
    expect(await row(invitee.id, a.id)).toMatchObject({ status: "active", application_answers: { "Hvor bor du?": "Horne" } });
  });

  it("refuses a person banned in A and writes nothing in C", async () => {
    const { a, c, g } = await tree();
    const invitee = await createUser();
    await createMembership(invitee.id, a.id, { status: "banned" });
    await expect(
      as(invitee.id, (ctx) => joinParentChain(ctx, { groupId: g.id, userId: invitee.id, invitedById: null })),
    ).rejects.toMatchObject({ code: "forbidden" });
    expect(await row(invitee.id, c.id)).toBeNull();
    expect((await row(invitee.id, a.id))!.status).toBe("banned");
  });

  it("refuses a person expelled from C", async () => {
    const { a, c, g } = await tree();
    const invitee = await createUser();
    await createMembership(invitee.id, a.id);
    await createMembership(invitee.id, c.id, { status: "expelled" });
    await expect(
      as(invitee.id, (ctx) => joinParentChain(ctx, { groupId: g.id, userId: invitee.id, invitedById: null })),
    ).rejects.toMatchObject({ code: "forbidden" });
  });

  it("writes nothing for an ancestor's admin, and returns []", async () => {
    const { a, c, g } = await tree();
    const rootAdmin = await createUser();
    await createMembership(rootAdmin.id, a.id, { role: "admin" });
    const joined = await as(rootAdmin.id, (ctx) => joinParentChain(ctx, { groupId: g.id, userId: rootAdmin.id, invitedById: null }));
    expect(joined).toEqual([]);
    expect(await row(rootAdmin.id, c.id)).toBeNull();
  });

  it("tells each joined parent's admins", async () => {
    const { a, c, g } = await tree();
    const aAdmin = await createUser();
    const cAdmin = await createUser();
    await createMembership(aAdmin.id, a.id, { role: "admin" });
    await createMembership(cAdmin.id, a.id);
    await createMembership(cAdmin.id, c.id, { role: "admin" });
    const invitee = await createUser();
    await as(invitee.id, (ctx) => joinParentChain(ctx, { groupId: g.id, userId: invitee.id, invitedById: null }));
    const rows = await admin<{ user_id: string; group_id: string }[]>`
      SELECT user_id, group_id FROM notifications
       WHERE notification_type = ${NOTIFICATION_TYPES.joinedViaSubGroup} AND actor_id = ${invitee.id}
       ORDER BY group_id = ${a.id} DESC`;
    expect(rows.map((r) => [Number(r.user_id), Number(r.group_id)])).toEqual([
      [aAdmin.id, a.id],
      [cAdmin.id, c.id],
    ]);
  });

  // Review fix: A is written before C, when the newcomer cannot yet see G (members-only under C).
  it("names the sub-group to the root's admins too, given by the caller", async () => {
    const { a, g } = await tree();
    const aAdmin = await createUser();
    await createMembership(aAdmin.id, a.id, { role: "admin" });
    const invitee = await createUser();
    await as(invitee.id, (ctx) =>
      joinParentChain(ctx, { groupId: g.id, subGroupName: g.name, userId: invitee.id, invitedById: null }),
    );
    const [n] = await admin<{ data: { sub_group_name: string | null } }[]>`
      SELECT data FROM notifications
       WHERE notification_type = ${NOTIFICATION_TYPES.joinedViaSubGroup} AND user_id = ${aAdmin.id}`;
    expect(n!.data.sub_group_name).toBe(g.name);
  });

  // Review fix: two accepts at once (two tabs, a retry) must not race the parent INSERT into a 500.
  it("serialises two concurrent joins of the same chain", async () => {
    const { a, c, g } = await tree();
    const invitee = await createUser();
    const run = () => as(invitee.id, (ctx) => joinParentChain(ctx, { groupId: g.id, userId: invitee.id, invitedById: null }));
    const results = await Promise.allSettled([run(), run(), run()]);
    expect(results.map((r) => r.status)).toEqual(["fulfilled", "fulfilled", "fulfilled"]);
    expect((await row(invitee.id, a.id))!.status).toBe("active");
    expect((await row(invitee.id, c.id))!.status).toBe("active");
  });
});

describe("missingParents", () => {
  it("is the whole chain for nobody, and nothing for a member of C", async () => {
    const { a, c, g } = await tree();
    const member = await createUser();
    await createMembership(member.id, a.id);
    await createMembership(member.id, c.id);
    const viewer = await createUser();
    expect((await as(viewer.id, (ctx) => missingParents(ctx, g.id, null))).map((p) => p.id)).toEqual([a.id, c.id]);
    expect(await as(member.id, (ctx) => missingParents(ctx, g.id, member.id))).toEqual([]);
  });

  it("leaves out only the parents the person is already in", async () => {
    const { a, c, g } = await tree();
    const halfway = await createUser();
    await createMembership(halfway.id, a.id);
    expect((await as(halfway.id, (ctx) => missingParents(ctx, g.id, halfway.id))).map((p) => p.id)).toEqual([c.id]);
  });
});
