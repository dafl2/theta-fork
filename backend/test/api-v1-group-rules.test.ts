import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildServer } from "../src/server.ts";
import {
  admin,
  createGroup,
  createMembership,
  createPost,
  createUser,
  uniq,
  type SeededGroup,
  type SeededUser,
} from "./factories.ts";
import { signIn } from "./groups-factories.ts";

/**
 * GROUP RULES (OSO-648) — `/groups/{ref}/rules` and the verdict citation.
 *
 * What this file pins:
 *
 *  1. THE ACCESS LINE, both directions. Reads follow the group SHELL — a
 *     stranger and an anonymous visitor read a public group's rules, a
 *     stranger reads a PRIVATE group's rules (its shell is the application
 *     form), and a secret group's rules are a 404 byte-identical to a group
 *     that does not exist. Writes are the ADMIN's: a moderator — who may CITE
 *     a rule — gets 403 trying to edit the list.
 *
 *  2. DENSE POSITIONS. Create appends; `PATCH {position}` moves and shifts
 *     the others; DELETE closes the gap. After every mutation the list reads
 *     1..N with no holes, because "regel 3" is only meaningful while the
 *     numbering is.
 *
 *  3. THE CITATION. `hide-post`/`delete-post` accept `ruleId`, refuse another
 *     group's rule BY NAME, answer the flag with `rule: {id, position,
 *     title}`, and the author's notification names the rule. `dismiss` does
 *     not take the field at all. Deleting the rule afterwards nulls the
 *     flag's citation and leaves the notification's snapshot alone.
 */

let app: FastifyInstance;

let groupAdmin: SeededUser;
let moderator: SeededUser;
let member: SeededUser;
let stranger: SeededUser;

let publicG: SeededGroup;
let privateG: SeededGroup;
let secretG: SeededGroup;
let otherG: SeededGroup;

const cookies: Record<string, string> = {};
const CLIENT = { "x-theta-client": "theta-test/1.0" };

const get = (url: string, user?: SeededUser) =>
  app.inject({
    method: "GET",
    url,
    ...(user ? { headers: { cookie: cookies[user.id]! } } : {}),
  });

const send = (
  method: "POST" | "PATCH" | "DELETE",
  url: string,
  user: SeededUser | null,
  payload?: Record<string, unknown>,
) =>
  app.inject({
    method,
    url,
    headers: {
      ...CLIENT,
      ...(user ? { cookie: cookies[user.id]! } : {}),
      "idempotency-key": randomUUID(),
    },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });

/** The whole list as `[position, title]` pairs — the invariant most asserts read. */
async function listed(groupRef: string | number, user?: SeededUser) {
  const res = await get(`/api/v1/groups/${groupRef}/rules`, user);
  expect(res.statusCode).toBe(200);
  const body = res.json() as {
    data: { id: number; position: number; title: string }[];
  };
  return body.data;
}

beforeAll(async () => {
  app = await buildServer();
  await app.ready();

  groupAdmin = await createUser({ name: "Regeladmin" });
  moderator = await createUser({ name: "Regelmoderator" });
  member = await createUser({ name: "Regelmedlem" });
  stranger = await createUser({ name: "Regelfremmed" });

  publicG = await createGroup({ privacyLevel: "public_group", slug: uniq("regler") });
  privateG = await createGroup({ privacyLevel: "private_group", slug: uniq("regler-privat") });
  secretG = await createGroup({ privacyLevel: "secret_group", slug: uniq("regler-hemmelig") });
  otherG = await createGroup({ privacyLevel: "public_group", slug: uniq("regler-anden") });

  for (const g of [publicG, privateG, secretG]) {
    await createMembership(groupAdmin.id, g.id, { role: "admin" });
    await createMembership(moderator.id, g.id, { role: "moderator" });
    await createMembership(member.id, g.id, { role: "member" });
  }
  await createMembership(groupAdmin.id, otherG.id, { role: "admin" });

  for (const user of [groupAdmin, moderator, member, stranger]) {
    cookies[user.id] = await signIn(user.id);
  }
});

afterAll(async () => {
  await app.close();
});

describe("CRUD and ordering", () => {
  it("appends, edits, moves and deletes, keeping positions dense 1..N", async () => {
    for (const title of ["Vær venlig", "Ingen reklamer", "Hold dig til emnet"]) {
      const res = await send("POST", `/api/v1/groups/${publicG.slug}/rules`, groupAdmin, {
        title,
      });
      expect(res.statusCode).toBe(201);
    }
    let rules = await listed(publicG.slug, groupAdmin);
    expect(rules.map((r) => [r.position, r.title])).toEqual([
      [1, "Vær venlig"],
      [2, "Ingen reklamer"],
      [3, "Hold dig til emnet"],
    ]);

    // Edit title and body on one PATCH; position untouched.
    const second = rules[1]!;
    const edit = await send(
      "PATCH",
      `/api/v1/groups/${publicG.slug}/rules/${second.id}`,
      groupAdmin,
      { title: "Ingen reklamer eller salg", body: "Heller ikke i kommentarer." },
    );
    expect(edit.statusCode).toBe(200);
    expect(edit.json().data).toMatchObject({
      id: second.id,
      position: 2,
      title: "Ingen reklamer eller salg",
      body: "Heller ikke i kommentarer.",
    });

    // Move the last rule to the top; everything shifts down one.
    const last = rules[2]!;
    const move = await send(
      "PATCH",
      `/api/v1/groups/${publicG.slug}/rules/${last.id}`,
      groupAdmin,
      { position: 1 },
    );
    expect(move.statusCode).toBe(200);
    expect(move.json().data.position).toBe(1);
    rules = await listed(publicG.slug, groupAdmin);
    expect(rules.map((r) => [r.position, r.title])).toEqual([
      [1, "Hold dig til emnet"],
      [2, "Vær venlig"],
      [3, "Ingen reklamer eller salg"],
    ]);

    // Delete the middle rule; the gap closes.
    const del = await send(
      "DELETE",
      `/api/v1/groups/${publicG.slug}/rules/${rules[1]!.id}`,
      groupAdmin,
    );
    expect(del.statusCode).toBe(204);
    rules = await listed(publicG.slug, groupAdmin);
    expect(rules.map((r) => [r.position, r.title])).toEqual([
      [1, "Hold dig til emnet"],
      [2, "Ingen reklamer eller salg"],
    ]);
  });

  it("caps the list at 15", async () => {
    const g = await createGroup({ privacyLevel: "public_group", slug: uniq("regler-fuld") });
    await createMembership(groupAdmin.id, g.id, { role: "admin" });
    for (let i = 1; i <= 15; i++) {
      const res = await send("POST", `/api/v1/groups/${g.slug}/rules`, groupAdmin, {
        title: `Regel ${i}`,
      });
      expect(res.statusCode).toBe(201);
    }
    const overflow = await send("POST", `/api/v1/groups/${g.slug}/rules`, groupAdmin, {
      title: "Regel 16",
    });
    expect(overflow.statusCode).toBe(422);
  });

  it("a position past the end means last, and a cross-group rule id is a 404", async () => {
    const rules = await listed(publicG.slug, groupAdmin);
    const first = rules[0]!;
    const move = await send(
      "PATCH",
      `/api/v1/groups/${publicG.slug}/rules/${first.id}`,
      groupAdmin,
      { position: 15 },
    );
    expect(move.statusCode).toBe(200);
    expect(move.json().data.position).toBe(rules.length);

    // The same rule addressed through ANOTHER group the caller administers.
    for (const method of ["PATCH", "DELETE"] as const) {
      const res = await send(
        method,
        `/api/v1/groups/${otherG.slug}/rules/${first.id}`,
        groupAdmin,
        method === "PATCH" ? { title: "Kapret" } : undefined,
      );
      expect(res.statusCode).toBe(404);
    }
  });
});

describe("the access line", () => {
  it("reads follow the shell: public for anyone, private for a stranger, secret gone", async () => {
    await send("POST", `/api/v1/groups/${privateG.slug}/rules`, groupAdmin, {
      title: "Privat regel",
    });
    await send("POST", `/api/v1/groups/${secretG.slug}/rules`, groupAdmin, {
      title: "Hemmelig regel",
    });

    // Anonymous and stranger both read a public group's rules.
    expect((await get(`/api/v1/groups/${publicG.slug}/rules`)).statusCode).toBe(200);
    expect((await get(`/api/v1/groups/${publicG.slug}/rules`, stranger)).statusCode).toBe(200);
    // A private group's shell — and therefore its rules — is readable too.
    const privateRead = await get(`/api/v1/groups/${privateG.slug}/rules`, stranger);
    expect(privateRead.statusCode).toBe(200);
    expect(privateRead.json().data.map((r: { title: string }) => r.title)).toEqual([
      "Privat regel",
    ]);
    // A secret group's rules vanish with the group (D7).
    expect((await get(`/api/v1/groups/${secretG.slug}/rules`, stranger)).statusCode).toBe(404);
    // The member inside reads them.
    expect((await get(`/api/v1/groups/${secretG.slug}/rules`, member)).statusCode).toBe(200);
  });

  it("writes are the admin's: moderator and member get 403, and `can` says so", async () => {
    for (const user of [moderator, member]) {
      const res = await send("POST", `/api/v1/groups/${publicG.slug}/rules`, user, {
        title: "Ikke min liste",
      });
      expect(res.statusCode).toBe(403);
    }
    const asModerator = await listed(publicG.slug, moderator);
    const asAdmin = await listed(publicG.slug, groupAdmin);
    expect(asModerator.every((r: any) => r.can.edit === false && r.can.delete === false)).toBe(true);
    expect(asAdmin.every((r: any) => r.can.edit === true && r.can.delete === true)).toBe(true);
  });
});

describe("the verdict citation", () => {
  /** A pending flag on a fresh post by `member`, reported automatically. */
  async function seedFlaggedPost(groupId: number): Promise<number> {
    const posts = await admin<{ id: number }[]>`
      INSERT INTO posts (container_type, container_id, group_id, author_id,
                         body_raw, body_html, published_at)
      VALUES ('group', ${groupId}, ${groupId}, ${member.id},
              'reklame reklame', '<p>reklame reklame</p>', now())
      RETURNING id`;
    const postId = Number(posts[0]!.id);
    const flags = await admin<{ id: number }[]>`
      INSERT INTO moderation_flags (post_id, group_id, flagged_by_id, is_automatic, status)
      VALUES (${postId}, ${groupId}, null, true, 'pending')
      RETURNING id`;
    return Number(flags[0]!.id);
  }

  it("hide-post records the rule, the flag answers it, and the author is told by name", async () => {
    const rules = await listed(publicG.slug, groupAdmin);
    const cited = rules.find((r) => r.title === "Ingen reklamer eller salg")!;
    const flagId = await seedFlaggedPost(publicG.id);

    const verdict = await send("POST", `/api/v1/flags/${flagId}/hide-post`, moderator, {
      note: "Se reglerne.",
      ruleId: cited.id,
    });
    expect(verdict.statusCode).toBe(200);
    expect(verdict.json().data.rule).toEqual({
      id: cited.id,
      position: cited.position,
      title: "Ingen reklamer eller salg",
    });

    // The author's notification names the rule — snapshot, rendered server-side.
    const bell = await get(`/api/v1/notifications`, member);
    expect(bell.statusCode).toBe(200);
    const texts = bell.json().data.map((n: { text: string }) => n.text);
    // "er skjult", not "blev afvist" (OSO-666): the author is told which
    // removal it was, because a hidden post can still be read and shown again.
    expect(
      texts.some((t: string) =>
        t.includes(
          `er skjult med henvisning til regel ${cited.position} (Ingen reklamer eller salg): Se reglerne.`,
        ),
      ),
    ).toBe(true);
  });

  it("delete-post takes the citation too; deleting the rule later nulls it, not the audit row", async () => {
    const rules = await listed(publicG.slug, groupAdmin);
    const cited = rules[0]!;
    const flagId = await seedFlaggedPost(publicG.id);

    const verdict = await send("POST", `/api/v1/flags/${flagId}/delete-post`, moderator, {
      ruleId: cited.id,
    });
    expect(verdict.statusCode).toBe(200);
    expect(verdict.json().data.rule?.id).toBe(cited.id);

    const del = await send(
      "DELETE",
      `/api/v1/groups/${publicG.slug}/rules/${cited.id}`,
      groupAdmin,
    );
    expect(del.statusCode).toBe(204);

    const queue = await get(
      `/api/v1/groups/${publicG.slug}/flags?status=all`,
      moderator,
    );
    expect(queue.statusCode).toBe(200);
    const row = queue
      .json()
      .data.find((f: { id: number }) => f.id === flagId);
    expect(row).toBeDefined();
    expect(row.rule).toBeNull();
    expect(row.status).toBe("post_deleted");
  });

  it("a reporter can cite a rule; the claim shows on the queue and never leaks into the verdict", async () => {
    const reporter = await createUser({ name: "Regelanmelder" });
    await createMembership(reporter.id, publicG.id, { role: "member" });
    cookies[reporter.id] = await signIn(reporter.id);

    const rules = await listed(publicG.slug, groupAdmin);
    const claimed = rules[0]!;
    const posts = await admin<{ id: number }[]>`
      INSERT INTO posts (container_type, container_id, group_id, author_id,
                         body_raw, body_html, published_at)
      VALUES ('group', ${publicG.id}, ${publicG.id}, ${member.id},
              'spam spam', '<p>spam spam</p>', now())
      RETURNING id`;
    const postId = Number(posts[0]!.id);

    const report = await send("POST", `/api/v1/posts/${postId}/flags`, reporter, {
      reason: "Bryder reglerne",
      ruleId: claimed.id,
    });
    expect(report.statusCode).toBe(201);
    expect(report.json().data.reportedRule).toEqual({
      id: claimed.id,
      position: claimed.position,
      title: claimed.title,
    });
    // The claim is the reporter's; the verdict has cited nothing.
    expect(report.json().data.rule).toBeNull();

    // A verdict WITHOUT an explicit ruleId does not inherit the claim.
    const flagId = report.json().data.id;
    const verdict = await send("POST", `/api/v1/flags/${flagId}/hide-post`, moderator, {});
    expect(verdict.statusCode).toBe(200);
    expect(verdict.json().data.rule).toBeNull();
    expect(verdict.json().data.reportedRule?.id).toBe(claimed.id);

    // A rule from another group is refused by name at filing time too.
    const foreignRes = await send("POST", `/api/v1/groups/${otherG.slug}/rules`, groupAdmin, {
      title: "Andet steds fra",
    });
    const foreign = foreignRes.json().data;
    const posts2 = await admin<{ id: number }[]>`
      INSERT INTO posts (container_type, container_id, group_id, author_id,
                         body_raw, body_html, published_at)
      VALUES ('group', ${publicG.id}, ${publicG.id}, ${member.id},
              'mere spam', '<p>mere spam</p>', now())
      RETURNING id`;
    const bad = await send("POST", `/api/v1/posts/${Number(posts2[0]!.id)}/flags`, reporter, {
      ruleId: foreign.id,
    });
    expect(bad.statusCode).toBe(422);
    expect(bad.json().error.fields?.[0]?.path).toBe("ruleId");
  });

  it("refuses another group's rule by name, and dismiss does not take the field at all", async () => {
    await send("POST", `/api/v1/groups/${otherG.slug}/rules`, groupAdmin, {
      title: "Fremmed regel",
    });
    const foreign = (await listed(otherG.slug, groupAdmin))[0]!;
    const flagId = await seedFlaggedPost(publicG.id);

    const wrongGroup = await send("POST", `/api/v1/flags/${flagId}/hide-post`, moderator, {
      ruleId: foreign.id,
    });
    expect(wrongGroup.statusCode).toBe(422);
    expect(wrongGroup.json().error.fields?.[0]?.path).toBe("ruleId");

    // `dismiss` keeps the plain body: an unknown key is a 422 from the schema.
    const dismissed = await send("POST", `/api/v1/flags/${flagId}/dismiss`, moderator, {
      ruleId: foreign.id,
    });
    expect(dismissed.statusCode).toBe(422);

    // Nothing above resolved the flag.
    const clean = await send("POST", `/api/v1/flags/${flagId}/dismiss`, moderator, {});
    expect(clean.statusCode).toBe(200);
    expect(clean.json().data.rule).toBeNull();
  });
});

/**
 * THE DIRECT REMOVALS (OSO-663). The ⋮-menu's hide and delete used to reach
 * the author as pure absence — which is exactly why OSO-648 left the citation
 * off that path. Now they send the same `postRejected` notification as the
 * queue's verdicts, rule and all, and the same fixture rules pin it.
 */
describe("the direct removals (OSO-663)", () => {
  const notificationCount = async (userId: number, postId: number) => {
    const rows = await admin<{ n: number }[]>`
      SELECT count(*)::int AS n FROM notifications
       WHERE user_id = ${userId} AND post_id = ${postId}`;
    return rows[0]!.n;
  };

  const bellTexts = async (user: SeededUser) => {
    const bell = await get(`/api/v1/notifications`, user);
    expect(bell.statusCode).toBe(200);
    return bell.json().data.map((n: { text: string }) => n.text) as string[];
  };

  /** Earlier describes edit, move and delete the shared list — seed our own. */
  async function seedCitedRule() {
    const res = await send("POST", `/api/v1/groups/${publicG.slug}/rules`, groupAdmin, {
      title: "Ingen skjulte reklamer",
    });
    expect(res.statusCode).toBe(201);
    return res.json().data as { id: number; position: number; title: string };
  }

  it("hide from the ⋮ menu notifies the author and names the cited rule", async () => {
    const cited = await seedCitedRule();
    const postId = await createPost({
      groupId: publicG.id,
      authorId: member.id,
      bodyRaw: "Skjules direkte",
    });

    const res = await send("POST", `/api/v1/posts/${postId}/hide`, moderator, {
      ruleId: cited.id,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.isHidden).toBe(true);

    // The audit reason carries the rule when no free-text reason was given.
    const rows = await admin<{ hidden_reason: string }[]>`
      SELECT hidden_reason FROM posts WHERE id = ${postId}`;
    expect(rows[0]!.hidden_reason).toBe(
      `Regel ${cited.position}: Ingen skjulte reklamer`,
    );

    const texts = await bellTexts(member);
    expect(
      texts.some((t) =>
        t.includes(
          `er skjult med henvisning til regel ${cited.position} (Ingen skjulte reklamer)`,
        ),
      ),
    ).toBe(true);
  });

  it("hide without a citation still notifies; hiding your own post stays silent", async () => {
    const plain = await createPost({
      groupId: publicG.id,
      authorId: member.id,
      bodyRaw: "Skjult uden regel",
    });
    expect(
      (await send("POST", `/api/v1/posts/${plain}/hide`, moderator, {})).statusCode,
    ).toBe(200);
    expect(await notificationCount(member.id, plain)).toBe(1);

    const own = await createPost({
      groupId: publicG.id,
      authorId: moderator.id,
      bodyRaw: "Min egen",
    });
    expect(
      (await send("POST", `/api/v1/posts/${own}/hide`, moderator, {})).statusCode,
    ).toBe(200);
    expect(await notificationCount(moderator.id, own)).toBe(0);
  });

  it("a moderator's DELETE ?ruleId= notifies with the rule; the author's own delete is silent", async () => {
    const cited = await seedCitedRule();
    const removed = await createPost({
      groupId: publicG.id,
      authorId: member.id,
      bodyRaw: "Slettes direkte",
    });

    const res = await send(
      "DELETE",
      `/api/v1/posts/${removed}?ruleId=${cited.id}`,
      moderator,
    );
    expect(res.statusCode).toBe(204);
    expect(await notificationCount(member.id, removed)).toBe(1);
    // And it says SLETTET — the other verb, from the other route (OSO-666).
    expect(
      (await bellTexts(member)).some((t) =>
        t.includes(`er slettet med henvisning til regel ${cited.position}`),
      ),
    ).toBe(true);

    const mine = await createPost({
      groupId: publicG.id,
      authorId: member.id,
      bodyRaw: "Sletter selv",
    });
    expect((await send("DELETE", `/api/v1/posts/${mine}`, member)).statusCode).toBe(204);
    expect(await notificationCount(member.id, mine)).toBe(0);
  });

  it("refuses another group's rule on both direct paths, and writes nothing", async () => {
    const foreign = (await listed(otherG.slug, groupAdmin))[0]!;
    const postId = await createPost({
      groupId: publicG.id,
      authorId: member.id,
      bodyRaw: "Roert af ingenting",
    });

    const badHide = await send("POST", `/api/v1/posts/${postId}/hide`, moderator, {
      ruleId: foreign.id,
    });
    expect(badHide.statusCode).toBe(422);
    expect(badHide.json().error.fields?.[0]?.path).toBe("ruleId");

    const badDelete = await send(
      "DELETE",
      `/api/v1/posts/${postId}?ruleId=${foreign.id}`,
      moderator,
    );
    expect(badDelete.statusCode).toBe(422);

    // Neither refusal hid, deleted or notified anything.
    expect((await get(`/api/v1/posts/${postId}`, member)).statusCode).toBe(200);
    expect(await notificationCount(member.id, postId)).toBe(0);
  });
});
