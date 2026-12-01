import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withData, type Viewer } from "../src/data/context.ts";
import { groupsRepo } from "../src/data/index.ts";
import {
  closeFactories,
  createGroup,
  createMembership,
  createUser,
  uniq,
} from "./factories.ts";

/**
 * The repository layer, driven exactly the way a route drives it — through
 * `withData()`, with the viewer as a required argument.
 *
 * This is the test that would have caught PR #107. Every case here is "a read
 * path that could return content the viewer must not see".
 *
 * THE LISTING IS NOT HERE ANY MORE. `listGroups` was the `/theta/*`
 * implementation of the groups directory and went with OSO-510; the collection
 * `/api/v1/groups` serves is covered where it lives. `api-v1-groups.test.ts`
 * asserts the existence rule for an anonymous caller, a signed-in stranger and
 * a member, and `acl-matrix.test.ts` sweeps `groups.list.q` as every actor —
 * the pending applicant included — for the secret group's canary.
 */
let member: Viewer;
let applicant: Viewer;
let stranger: Viewer;
const anonymous: Viewer = { id: null, isStaff: false };

let privateGroup: { id: number; slug: string };
let secretGroup: { id: number; slug: string };

beforeAll(async () => {
  const alice = await createUser();
  const mallory = await createUser();
  const bob = await createUser();
  member = { id: alice.id, isStaff: false };
  applicant = { id: mallory.id, isStaff: false };
  stranger = { id: bob.id, isStaff: false };

  privateGroup = await createGroup({ privacyLevel: "private_group" });
  secretGroup = await createGroup({ privacyLevel: "secret_group", slug: uniq("skjult") });

  for (const g of [privateGroup, secretGroup]) {
    await createMembership(alice.id, g.id, { status: "active", role: "admin" });
  }
  // Applied, not approved. Grants nothing.
  await createMembership(mallory.id, privateGroup.id, { status: "pending" });
  await createMembership(mallory.id, secretGroup.id, { status: "pending" });
});

afterAll(async () => {
  await closeFactories();
});

describe("group visibility through the repository", () => {
  /**
   * FLIPPED ON PURPOSE BY OSO-932. A stranger's lookup of a secret group by
   * id returned null. A Skjult group's shell opens by its id; only its LEGACY
   * SLUG still reads as absent to a stranger — the same null a missing group
   * gives, so the difference never tells a stranger it exists.
   */
  it("finds a Skjult group's shell by id, and returns null for its legacy slug", async () => {
    const [byId, bySlug, member] = await withData(stranger, async (ctx) => [
      await groupsRepo.findGroupById(ctx, secretGroup.id),
      await groupsRepo.loadGroupAccessByRef(ctx, { kind: "slug", slug: secretGroup.slug }),
      await groupsRepo.canSeeGroupContent(ctx, secretGroup.id),
    ]);
    expect(byId?.id).toBe(secretGroup.id);
    expect(bySlug).toBeNull();
    expect(member).toBe(false);
  });

  it("separates 'may see the shell' from 'may see the content'", async () => {
    const [shell, content] = await withData(applicant, async (ctx) => [
      await groupsRepo.findGroupById(ctx, privateGroup.id),
      await groupsRepo.canSeeGroupContent(ctx, privateGroup.id),
    ]);
    // The applicant can see the private group exists and apply to it...
    expect(shell?.id).toBe(privateGroup.id);
    // ...and can read not one post inside it.
    expect(content).toBe(false);
  });

  it("reports the viewer's own membership and nobody else's", async () => {
    const asMember = await withData(member, (ctx) =>
      groupsRepo.findGroupById(ctx, privateGroup.id),
    );
    expect(asMember?.viewerStatus).toBe("active");
    expect(asMember?.viewerRole).toBe("admin");
    expect(asMember?.memberCount).toBe(1);

    const asApplicant = await withData(applicant, (ctx) =>
      groupsRepo.findGroupById(ctx, privateGroup.id),
    );
    expect(asApplicant?.viewerStatus).toBe("pending");

    const asAnon = await withData(anonymous, (ctx) =>
      groupsRepo.findGroupById(ctx, privateGroup.id),
    );
    expect(asAnon?.viewerStatus).toBeNull();
  });
});
