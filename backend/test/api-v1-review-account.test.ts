import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { inviteTokenFor } from "../src/modules/auth/tokens.ts";
import { buildServer } from "../src/server.ts";
import { reportError } from "../src/sentry.ts";
import {
  admin,
  closeFactories,
  createGroup,
  createMembership,
  createPost,
  createUser,
  uniq,
  type SeededGroup,
  type SeededUser,
} from "./factories.ts";
import { signIn } from "./groups-factories.ts";
import { installMailOutbox, restoreMailOutbox, type MailOutbox } from "./mail-helpers.ts";

vi.mock("../src/sentry.ts", () => ({
  reportError: vi.fn(),
  startErrorTracking: () => false,
  stopErrorTracking: async () => {},
}));
const reported = vi.mocked(reportError);

/**
 * THE APP-STORE REVIEW ACCOUNT STAYS IN ITS OWN GROUPS.
 *
 * Apple's and Google's reviewers sign in with one shared account, and they
 * walked out of the demo group into real ones: joined a public group,
 * commented there, applied to a private one. `users.review_account` keeps the
 * account's current memberships as its sandbox: it takes part there as
 * anybody does, and every way INTO another group — or into an event outside
 * them — is refused. Reading a public group is not refused: anybody signed
 * out reads it too.
 */

let app: FastifyInstance;
let outbox: MailOutbox;
let staff: SeededUser;
let owner: SeededUser; // admin of every group here
let reviewer: SeededUser;
let sandbox: SeededGroup; // the reviewer's own group
let ownGroup: SeededGroup; // a demo group the reviewer administers
const cookies: Record<string, string> = {};
const CLIENT = { "x-theta-client": "theta-test/1.0" };

beforeAll(async () => {
  app = await buildServer();
  await app.ready();
  outbox = installMailOutbox();
  staff = await createUser({ name: "Site Admin", admin: true });
  owner = await createUser({ name: "Ejer" });
  reviewer = await createUser({ name: "John Doe" });
  for (const [name, user] of Object.entries({ staff, owner, reviewer })) {
    cookies[name] = await signIn(user.id);
  }
  sandbox = await createGroup({ privacyLevel: "private_group", slug: uniq("review") });
  await createMembership(owner.id, sandbox.id, { role: "admin" });
  await createMembership(reviewer.id, sandbox.id);
  ownGroup = await createGroup({ privacyLevel: "secret_group", slug: uniq("egen") });
  await createMembership(reviewer.id, ownGroup.id, { role: "admin" });
  await admin`UPDATE memberships SET joined_at = now() - interval '1 day' WHERE group_id = ${sandbox.id}`;

  const on = await req("PUT", `/admin/users/${reviewer.id}/review-account`, "staff", { enabled: true });
  expect(on.statusCode).toBe(200);
});

afterAll(async () => {
  restoreMailOutbox();
  await app.close();
  await closeFactories();
});

function req(method: "GET" | "POST" | "PUT" | "PATCH", url: string, who: string, body?: unknown) {
  return app.inject({
    method,
    url: `/api/v1${url}`,
    headers: { ...CLIENT, cookie: cookies[who]!, "idempotency-key": randomUUID() },
    ...(body === undefined ? {} : { payload: body as object }),
  });
}

const dataOf = (res: { body: string }) => JSON.parse(res.body).data;

/** A real public group the reviewer is not in — one per test, so none leans on another. */
async function realGroup(): Promise<SeededGroup> {
  const group = await createGroup({ privacyLevel: "public_group", slug: uniq("fugl") });
  await createMembership(owner.id, group.id, { role: "admin" });
  return group;
}

const membershipOf = async (userId: number, groupId: number) =>
  (await admin<{ status: string }[]>`
    SELECT status FROM memberships WHERE user_id = ${userId} AND group_id = ${groupId}`)[0]?.status ?? null;

async function publicEvent(groupId: number, extra: Record<string, unknown> = {}): Promise<number> {
  const res = await req("POST", "/events", "owner", {
    title: uniq("begivenhed"),
    startsAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
    groupIds: [groupId],
    isPublic: true,
    ...extra,
  });
  expect(res.statusCode).toBe(201);
  return dataOf(res).id as number;
}

describe("the switch", () => {
  it("is a site admin's, shows on the lookup, and turns 'Kan invitere' off with it", async () => {
    const lookup = dataOf(await req("GET", `/admin/users/lookup?q=${reviewer.id}`, "staff"));
    expect(lookup).toMatchObject({ reviewAccount: true, canInvite: false });
    expect(dataOf(await req("GET", "/me", "reviewer")).can.invite).toBe(false);
    expect((await req("PUT", `/admin/users/${reviewer.id}/review-account`, "owner", { enabled: false })).statusCode).toBe(403);
  });

  it("keeps 'Kan invitere' off while it is on", async () => {
    const res = await req("PUT", `/admin/users/${reviewer.id}/can-invite`, "staff", { enabled: true });
    expect(res.statusCode).toBe(409);
    expect(dataOf(await req("GET", `/admin/users/lookup?q=${reviewer.id}`, "staff")).canInvite).toBe(false);
  });

  it("withdraws an application it filed before, so nobody can approve it", async () => {
    const other = await createUser({ name: "Ansøger" });
    cookies.applicant = await signIn(other.id);
    const closed = await createGroup({ privacyLevel: "private_group", slug: uniq("lukket") });
    await createMembership(owner.id, closed.id, { role: "admin" });
    expect((await req("PUT", `/groups/${closed.slug}/membership`, "applicant", {})).statusCode).toBe(201);
    expect(await membershipOf(other.id, closed.id)).toBe("pending");

    await req("PUT", `/admin/users/${other.id}/review-account`, "staff", { enabled: true });
    expect(await membershipOf(other.id, closed.id)).toBeNull();
    expect((await req("POST", `/groups/${closed.slug}/members/${other.id}/approve`, "owner")).statusCode).toBe(404);
  });
});

describe("its own groups", () => {
  it("takes part there as any member does", async () => {
    const postId = await createPost({ groupId: sandbox.id, authorId: owner.id, bodyRaw: "Velkommen" });
    const comment = await req("POST", `/posts/${postId}/comments`, "reviewer", { bodyMarkdown: "Tak" });
    expect(comment.statusCode).toBe(201);
  });

  it("answers an event of its own group", async () => {
    const id = await publicEvent(sandbox.id);
    expect((await req("PUT", `/events/${id}/rsvp`, "reviewer", { status: "going" })).statusCode).toBe(200);
  });

  it("makes a members-only event there, but not a public one strangers could sign up for", async () => {
    const base = {
      title: uniq("demo"),
      startsAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
      groupIds: [sandbox.id],
    };
    const closed = await req("POST", "/events", "reviewer", base);
    expect(closed.statusCode).toBe(201);
    expect((await req("POST", "/events", "reviewer", { ...base, isPublic: true })).statusCode).toBe(403);
    const id = dataOf(closed).id as number;
    expect((await req("PATCH", `/events/${id}`, "reviewer", { isPublic: true })).statusCode).toBe(403);
  });

  it("invites nobody, even into a group it administers", async () => {
    const invite = await req("POST", `/groups/${ownGroup.slug}/invites`, "reviewer", { email: "fremmed@example.com" });
    expect(invite.statusCode).toBe(403);
    expect((await req("POST", `/groups/${ownGroup.slug}/invite-link`, "reviewer")).statusCode).toBe(403);
  });

  it("follows its own group's invitation link as the no-op it is for any member", async () => {
    const created = await req("POST", `/groups/${sandbox.slug}/invite-link`, "owner");
    const link = await req("POST", `/invite-links/${dataOf(created).id}/link`, "owner");
    const token = (dataOf(link).url as string).split("/").pop()!;
    expect((await req("POST", `/invite-links/token/${token}/join`, "reviewer")).statusCode).toBe(200);
  });
});

describe("every other group", () => {
  it("is read like anybody reads a public group", async () => {
    const real = await realGroup();
    expect((await req("GET", `/groups/${real.slug}`, "reviewer")).statusCode).toBe(200);
  });

  it("cannot be joined", async () => {
    const real = await realGroup();
    const res = await req("PUT", `/groups/${real.slug}/membership`, "reviewer", {});
    expect(res.statusCode).toBe(403);
    expect(await membershipOf(reviewer.id, real.id)).toBeNull();
  });

  it("cannot be entered by its invitation link", async () => {
    const real = await realGroup();
    const created = await req("POST", `/groups/${real.slug}/invite-link`, "owner");
    const link = await req("POST", `/invite-links/${dataOf(created).id}/link`, "owner");
    const token = (dataOf(link).url as string).split("/").pop()!;
    expect((await req("POST", `/invite-links/token/${token}/join`, "reviewer")).statusCode).toBe(403);
    expect(await membershipOf(reviewer.id, real.id)).toBeNull();
  });

  it("cannot be joined through a row it already has — an invitation, an expulsion", async () => {
    for (const status of ["invited", "expelled"]) {
      const real = await realGroup();
      await admin`INSERT INTO memberships (user_id, group_id, role, status)
                  VALUES (${reviewer.id}, ${real.id}, 'member', ${status})`;
      const res = await req("PUT", `/groups/${real.slug}/membership`, "reviewer", {});
      expect(res.statusCode, status).toBe(403);
      expect(await membershipOf(reviewer.id, real.id)).toBe(status);
    }
  });

  it("cannot be entered by an invitation", async () => {
    const real = await realGroup();
    const made = await req("POST", `/groups/${real.slug}/invites`, "owner", { email: reviewer.email });
    expect(made.statusCode).toBe(201);
    const res = await req("POST", `/invites/token/${inviteTokenFor(dataOf(made).id)}/accept`, "reviewer");
    expect(res.statusCode).toBe(403);
    expect(await membershipOf(reviewer.id, real.id)).not.toBe("active");
  });

  it("cannot answer one of its events, which would tell the organiser", async () => {
    const real = await realGroup();
    const id = await publicEvent(real.id, { openSignup: true });
    const res = await req("PUT", `/events/${id}/rsvp`, "reviewer", { status: "going" });
    expect(res.statusCode).toBe(403);
    const rsvps = await admin`SELECT 1 FROM event_rsvps WHERE event_id = ${id} AND user_id = ${reviewer.id}`;
    expect(rsvps).toHaveLength(0);
  });

  it("may still withdraw from one it answered before the switch", async () => {
    const real = await realGroup();
    const id = await publicEvent(real.id, { openSignup: true });
    await admin`INSERT INTO event_rsvps (event_id, user_id, status) VALUES (${id}, ${reviewer.id}, 'going')`;
    expect((await req("PUT", `/events/${id}/rsvp`, "reviewer", { status: "not_going" })).statusCode).toBe(200);
  });

  it("is told no by a mailed sign-up link — an answer, not an error for Sentry", async () => {
    const real = await realGroup();
    const id = await publicEvent(real.id, { openSignup: true });
    outbox.clear();
    reported.mockClear();
    await app.inject({
      method: "POST",
      url: `/api/v1/events/${id}/signups`,
      headers: CLIENT,
      payload: { email: reviewer.email, firstName: "John", lastName: "Doe" },
    });
    const token = /\/tilmelding\/(k[0-9]+\.[a-f0-9]+)/.exec(outbox.to(reviewer.email).at(-1)!.text)![1]!;
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/event-signups/redeem",
      headers: CLIENT,
      payload: { token },
    });
    expect(res.json().data.outcome).toBe("failed");
    expect(reported).not.toHaveBeenCalled();
    const rsvps = await admin`SELECT 1 FROM event_rsvps WHERE event_id = ${id} AND user_id = ${reviewer.id}`;
    expect(rsvps).toHaveLength(0);
  });

  it("cannot be signed up for through one of its events", async () => {
    const host = await realGroup();
    const id = await publicEvent(host.id, { openSignup: true, signupGroupId: host.id });
    const res = await req("PUT", `/events/${id}/rsvp`, "reviewer", { status: "going", joinGroup: true });
    expect(res.statusCode).toBe(403);
    expect(await membershipOf(reviewer.id, host.id)).toBeNull();
    const rsvps = await admin`SELECT 1 FROM event_rsvps WHERE event_id = ${id} AND user_id = ${reviewer.id}`;
    expect(rsvps).toHaveLength(0);
  });

  it("cannot be made — a group of its own would be one real people can join", async () => {
    expect((await req("POST", "/groups", "reviewer", { name: uniq("Ny") })).statusCode).toBe(403);
  });
});

describe("the backstop (drizzle/0112)", () => {
  it("refuses the write itself, whatever path makes it", async () => {
    const real = await realGroup();
    await expect(
      admin`INSERT INTO memberships (user_id, group_id, role, status, joined_at)
            VALUES (${reviewer.id}, ${real.id}, 'member', 'active', now())`,
    ).rejects.toMatchObject({ code: "42501" });
    await admin`INSERT INTO memberships (user_id, group_id, role, status)
                VALUES (${reviewer.id}, ${real.id}, 'member', 'invited')`;
    await expect(
      admin`UPDATE memberships SET status = 'pending' WHERE user_id = ${reviewer.id} AND group_id = ${real.id}`,
    ).rejects.toMatchObject({ code: "42501" });
    // A row it already has stays writable.
    await admin`UPDATE memberships SET is_favourite = true WHERE user_id = ${reviewer.id} AND group_id = ${sandbox.id}`;
  });
});

describe("turned off again", () => {
  it("joins like anybody", async () => {
    const real = await realGroup();
    const other = await createUser({ name: "Tidligere review" });
    cookies.other = await signIn(other.id);
    await req("PUT", `/admin/users/${other.id}/review-account`, "staff", { enabled: true });
    expect((await req("PUT", `/groups/${real.slug}/membership`, "other", {})).statusCode).toBe(403);

    const off = await req("PUT", `/admin/users/${other.id}/review-account`, "staff", { enabled: false });
    expect(dataOf(off).reviewAccount).toBe(false);
    expect((await req("PUT", `/groups/${real.slug}/membership`, "other", {})).statusCode).toBe(201);
  });
});
