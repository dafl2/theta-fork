import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildServer } from "../src/server.ts";
import {
  admin,
  closeFactories,
  createGroup,
  createMembership,
  createUser,
  uniq,
  type SeededGroup,
  type SeededUser,
} from "./factories.ts";
import { signIn } from "./groups-factories.ts";

/**
 * THE GROUP'S WELCOME GREETING — OSO-347, narrowed to one source by OSO-561
 *
 * A group greets a new member with its DESCRIPTION. There is no second source
 * any more: the written `welcome_text` override, the `welcome_text_set_at`
 * stamp that dated it and the two CHECK constraints that held them together
 * are gone (drizzle/0038), and so is `Group.welcomeText` on the wire.
 *
 * What survives is a fallback and a predicate, and the predicate is still the
 * whole risk. `showWelcomeExpr` (src/data/groups.ts) fails SILENTLY when it is
 * wrong in either direction: a greeting drawn for the wrong person is a group
 * telling a two-year member "welcome", and a greeting drawn for nobody looks
 * exactly like a feature that shipped fine. Neither shows up as an error.
 *
 * So the file is organised around the clauses rather than around the routes:
 *
 *  1. THE GREETING. It is the group's `description`, trimmed; a group with no
 *     description greets with nothing.
 *  2. THE CUTOFF. It is the group's own `created_at` — the honest date for a
 *     self-description — and it is what stops a member who somehow has no
 *     `joined_at` from being greeted.
 *  3. WHO SEES IT. Pending/invited/banned no; anonymous no; dismissed no.
 *  4. DISMISSAL IS ONE-WAY and is the member's own.
 *  5. THE GREETING IS A MEMBERS' SURFACE — `null` for a viewer who cannot read
 *     the group's content, so a private group's greeting does not travel in
 *     its shell even though its `description` does.
 */

let app: FastifyInstance;

let owner: SeededUser; //     active admin
let newcomer: SeededUser; //  active member
let oldTimer: SeededUser; //  active member
let applicant: SeededUser; // pending
let stranger: SeededUser; //  signed in, no relationship

let group: SeededGroup;
let privateG: SeededGroup;

const cookies: Record<string, string> = {};
const CLIENT = { "x-theta-client": "theta-test/1.0" };

const DESCRIPTION = "Vi passer fælleshaven på Thoravej og bytter stiklinger.";

beforeAll(async () => {
  app = await buildServer();
  await app.ready();

  owner = await createUser({ name: "Ejer" });
  newcomer = await createUser({ name: "Nytilkommen" });
  oldTimer = await createUser({ name: "Gammelt medlem" });
  applicant = await createUser({ name: "Ansoeger" });
  stranger = await createUser({ name: "Fremmed" });

  for (const [name, user] of Object.entries({
    owner,
    newcomer,
    oldTimer,
    applicant,
    stranger,
  })) {
    cookies[name] = await signIn(user.id);
  }

  group = await createGroup({ privacyLevel: "public_group", slug: uniq("velkomst") });
  privateG = await createGroup({ privacyLevel: "private_group", slug: uniq("privat-velkomst") });

  await createMembership(owner.id, group.id, { role: "admin" });
  await createMembership(oldTimer.id, group.id);
  await createMembership(newcomer.id, group.id);
  await createMembership(applicant.id, group.id, { status: "pending" });
  await createMembership(owner.id, privateG.id, { role: "admin" });
});

afterAll(async () => {
  await app.close();
  await closeFactories();
});

/**
 * Back to "no greeting, and every member joined a week ago — after the group
 * was created" before each test, so each one sets up only the fact it is about.
 */
beforeEach(async () => {
  await admin`
    UPDATE groups SET description = NULL, created_at = now() - interval '30 days'
     WHERE id IN (${group.id}, ${privateG.id})`;
  await admin`
    UPDATE memberships
       SET welcome_dismissed_at = NULL, joined_at = now() - interval '7 days'
     WHERE group_id = ${group.id}`;
});

function get(url: string, who?: string) {
  return app.inject({
    method: "GET",
    url,
    ...(who ? { headers: { cookie: cookies[who]! } } : {}),
  });
}

function write(
  method: "POST" | "PATCH",
  url: string,
  who: string | null,
  body?: unknown,
) {
  return app.inject({
    method,
    url,
    headers: { ...CLIENT, ...(who ? { cookie: cookies[who]! } : {}) },
    ...(body === undefined ? {} : { payload: body as object }),
  });
}

type GroupDoc = {
  data: {
    description: string | null;
    welcomeGreeting: string | null;
    viewerMembership: { showWelcome: boolean } | null;
  };
};

const groupAs = async (who?: string): Promise<GroupDoc["data"]> =>
  (await get(`/api/v1/groups/${group.slug}`, who)).json<GroupDoc>().data;

async function dismissalOf(userId: number): Promise<Date | null> {
  const rows = await admin<{ welcome_dismissed_at: Date | null }[]>`
    SELECT welcome_dismissed_at FROM memberships
     WHERE group_id = ${group.id} AND user_id = ${userId}`;
  return rows[0]!.welcome_dismissed_at;
}

/** Give the group something to greet with. */
const describeGroup = (text: string) =>
  write("PATCH", `/api/v1/groups/${group.slug}`, "owner", { description: text });

// 1. The greeting.

describe("the greeting", () => {
  it("is the group's description", async () => {
    await describeGroup(DESCRIPTION);

    const doc = await groupAs("newcomer");
    expect(doc.welcomeGreeting).toBe(DESCRIPTION);
    expect(doc.viewerMembership!.showWelcome).toBe(true);
  });

  it("follows the description when it is rewritten", async () => {
    await describeGroup(DESCRIPTION);
    await describeGroup("Vi er flyttet til Nørrebroparken.");

    expect((await groupAs("newcomer")).welcomeGreeting).toBe(
      "Vi er flyttet til Nørrebroparken.",
    );
  });

  it("is nothing at all when the group has no description", async () => {
    const doc = await groupAs("newcomer");
    expect(doc.welcomeGreeting).toBeNull();
    expect(doc.viewerMembership!.showWelcome).toBe(false);
  });

  /** A description of nothing but whitespace is a description of nothing. */
  it("is nothing when the description is blank", async () => {
    await admin`UPDATE groups SET description = '   ' WHERE id = ${group.id}`;

    const doc = await groupAs("newcomer");
    expect(doc.welcomeGreeting).toBeNull();
    expect(doc.viewerMembership!.showWelcome).toBe(false);
  });

  /**
   * THE FIELD IS GONE, and a client still sending it is told so rather than
   * having it quietly ignored: both write bodies are `strictObject`.
   */
  it("has no `welcomeText` override left to write", async () => {
    const res = await write("PATCH", `/api/v1/groups/${group.slug}`, "owner", {
      welcomeText: "Velkommen! Skriv gerne en hilsen i tråden.",
    });
    expect(res.statusCode).toBe(422);
    expect((await groupAs("owner")).welcomeGreeting).toBeNull();
  });

  it("is not on the group document either", async () => {
    await describeGroup(DESCRIPTION);
    expect(await groupAs("owner")).not.toHaveProperty("welcomeText");
  });

  /**
   * The one member every group has from its first second, and the one who must
   * not be greeted: `joined_at >= created_at` holds by construction for the
   * creator, so the description they just typed would be handed straight back
   * to them on the screen they land on. `createGroup` stamps their dismissal.
   */
  it("does not greet the person who just created the group", async () => {
    const res = await write("POST", "/api/v1/groups", "stranger", {
      name: uniq("Ny gruppe"),
      description: "Vi dyrker gulerødder",
    });
    expect(res.statusCode).toBe(201);

    const created = res.json<GroupDoc>().data;
    expect(created.welcomeGreeting).toBe("Vi dyrker gulerødder");
    expect(created.viewerMembership!.showWelcome).toBe(false);
  });
});

// 2. The cutoff.

/**
 * OSO-561 dropped `welcome_text_set_at`, so the cutoff is the group's own
 * `created_at` and nothing else. Two facts are worth pinning, because both are
 * the kind that look right until the day they are not.
 */
describe("the cutoff is the group's own created_at", () => {
  it("greets a member who joined after the group existed, which is all of them", async () => {
    await describeGroup(DESCRIPTION);
    await admin`
      UPDATE memberships SET joined_at = now() - interval '29 days'
       WHERE group_id = ${group.id} AND user_id = ${oldTimer.id}`;

    expect((await groupAs("oldTimer")).viewerMembership!.showWelcome).toBe(true);
  });

  /**
   * NOT A TAUTOLOGY, which is why the comparison survived the column that used
   * to sit under it. `joined_at` is NULLable; a NULL folds the predicate to
   * false, and an active row with no arrival date is not somebody to greet.
   */
  it("does not greet an active row that has no joined_at at all", async () => {
    await describeGroup(DESCRIPTION);
    await admin`
      UPDATE memberships SET joined_at = NULL
       WHERE group_id = ${group.id} AND user_id = ${newcomer.id}`;

    expect((await groupAs("newcomer")).viewerMembership!.showWelcome).toBe(false);
  });
});

// 3. Who sees it.

describe("viewerMembership.showWelcome", () => {
  it("is false while the group has no greeting", async () => {
    expect((await groupAs("newcomer")).viewerMembership!.showWelcome).toBe(false);
  });

  it("is false for somebody who has closed it, and true for somebody who has not", async () => {
    await describeGroup(DESCRIPTION);
    await admin`
      UPDATE memberships SET welcome_dismissed_at = now()
       WHERE group_id = ${group.id} AND user_id = ${oldTimer.id}`;

    expect((await groupAs("newcomer")).viewerMembership!.showWelcome).toBe(true);
    expect((await groupAs("oldTimer")).viewerMembership!.showWelcome).toBe(false);
  });

  it("is false for a pending applicant, who has not arrived yet", async () => {
    await describeGroup(DESCRIPTION);
    // A pending row has no `joined_at` at all; make the clause that refuses it
    // the STATUS clause rather than a NULL comparison that would refuse anyway.
    await admin`
      UPDATE memberships SET joined_at = now()
       WHERE group_id = ${group.id} AND user_id = ${applicant.id}`;

    expect((await groupAs("applicant")).viewerMembership!.showWelcome).toBe(false);
  });

  it("is nothing at all for a non-member or an anonymous visitor", async () => {
    await describeGroup(DESCRIPTION);

    expect((await groupAs("stranger")).viewerMembership).toBeNull();
    expect((await groupAs()).viewerMembership).toBeNull();
  });
});

// 4. Dismissal.

describe("PATCH /groups/{ref}/membership {welcomeDismissed}", () => {
  beforeEach(async () => {
    await describeGroup(DESCRIPTION);
  });

  it("turns showWelcome false, for the member who sent it and nobody else", async () => {
    expect((await groupAs("newcomer")).viewerMembership!.showWelcome).toBe(true);
    expect((await groupAs("oldTimer")).viewerMembership!.showWelcome).toBe(true);

    const res = await write("PATCH", `/api/v1/groups/${group.slug}/membership`, "newcomer", {
      welcomeDismissed: true,
    });
    expect(res.statusCode).toBe(200);

    expect((await groupAs("newcomer")).viewerMembership!.showWelcome).toBe(false);
    expect((await groupAs("oldTimer")).viewerMembership!.showWelcome).toBe(true);
  });

  it("stamps the member's own row and no other", async () => {
    await write("PATCH", `/api/v1/groups/${group.slug}/membership`, "newcomer", {
      welcomeDismissed: true,
    });

    expect(await dismissalOf(newcomer.id)).not.toBeNull();
    expect(await dismissalOf(oldTimer.id)).toBeNull();
    expect(await dismissalOf(owner.id)).toBeNull();
  });

  /** There is no un-dismissing: `false` is not a value the field has. */
  it("refuses welcomeDismissed: false", async () => {
    const res = await write("PATCH", `/api/v1/groups/${group.slug}/membership`, "newcomer", {
      welcomeDismissed: false,
    });
    expect(res.statusCode).toBe(422);
    expect((await groupAs("newcomer")).viewerMembership!.showWelcome).toBe(true);
  });

  /**
   * Rewriting the description does NOT re-show the greeting to somebody who
   * closed it: the cutoff is the group's age, and the dismissal is not cleared.
   */
  it("survives the admin rewriting the description", async () => {
    await write("PATCH", `/api/v1/groups/${group.slug}/membership`, "newcomer", {
      welcomeDismissed: true,
    });
    await describeGroup(`${DESCRIPTION} (rettet)`);

    expect((await groupAs("newcomer")).viewerMembership!.showWelcome).toBe(false);
  });

  it("is 404 for a pending applicant — the same rule the other preferences use", async () => {
    const res = await write("PATCH", `/api/v1/groups/${group.slug}/membership`, "applicant", {
      welcomeDismissed: true,
    });
    expect(res.statusCode).toBe(404);
  });
});

// 5. The greeting is a members' surface.

describe("Group.welcomeGreeting", () => {
  it("reaches an admin who has long since dismissed their own greeting", async () => {
    await describeGroup(DESCRIPTION);
    await write("PATCH", `/api/v1/groups/${group.slug}/membership`, "owner", {
      welcomeDismissed: true,
    });

    const asOwner = await groupAs("owner");
    expect(asOwner.welcomeGreeting).toBe(DESCRIPTION);
    // The greeting is there to be drawn; the CARD is a separate answer.
    expect(asOwner.viewerMembership!.showWelcome).toBe(false);
  });

  /**
   * `description` travels in a private group's SHELL — a stranger weighing up
   * whether to apply reads it — and `welcomeGreeting` does not. They are the
   * same text under two different visibility rules, which is exactly why the
   * resolved greeting is its own field rather than a trim in the client.
   */
  it("does not travel in a private group's shell, though the description does", async () => {
    await write("PATCH", `/api/v1/groups/${privateG.slug}`, "owner", {
      description: DESCRIPTION,
    });

    const shell = (
      await get(`/api/v1/groups/${privateG.slug}`, "stranger")
    ).json<GroupDoc>().data;
    expect(shell.description).toBe(DESCRIPTION);
    expect(shell.welcomeGreeting).toBeNull();

    const inside = (
      await get(`/api/v1/groups/${privateG.slug}`, "owner")
    ).json<GroupDoc>().data;
    expect(inside.welcomeGreeting).toBe(DESCRIPTION);
  });
});
