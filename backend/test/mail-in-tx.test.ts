import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hashPassword } from "../src/auth/password.ts";
import { resetAuthRateLimits } from "../src/auth/rate-limit.ts";
import { config } from "../src/config.ts";
import { QUEUES } from "../src/modules/notifications/queue.ts";
import {
  startNotificationJobs,
  stopNotificationJobs,
} from "../src/modules/notifications/worker.ts";
import { buildServer } from "../src/server.ts";
import { admin, createGroup, createMembership, createUser, uniq, type SeededGroup } from "./factories.ts";
import { signIn } from "./groups-factories.ts";

/**
 * OSO-1616 #11: A ROW AND THE MAIL ABOUT IT COMMIT TOGETHER.
 *
 * Against the real queue (booted as the web process boots it, consuming
 * nothing), because the claim is about one Postgres transaction: a recorder
 * could only show the order of two calls.
 *
 * Three questions per route, each asked of the database:
 *
 * 1. committed: exactly one job, with the composed mail in it;
 * 2. NO WINDOW: a deferred constraint trigger runs at COMMIT, inside the
 *    request's transaction, and refuses the row unless the mail job for its
 *    address is already there, in the same snapshot. With the mail queued
 *    after the commit this is what fails;
 * 3. rolled back: a trigger that refuses every commit, after the row and the
 *    job are both written, leaves neither.
 */

const CLIENT = { "x-theta-client": "theta-test/1.0" };
const schema = config().PGBOSS_SCHEMA;
const jobTable = admin(`${schema}.job_common`);

let app: FastifyInstance;
let ownerCookie = "";
let linkToken = "";
let group: SeededGroup;

interface MailJob {
  data: { kind: string; to: string; subject: string; text: string; html: string };
  priority: number;
}

const mailJobs = (to: string) =>
  admin<MailJob[]>`
    SELECT data, priority FROM ${jobTable}
     WHERE name = ${QUEUES.mail} AND data->>'to' = ${to}`;

const post = (url: string, payload: Record<string, unknown>, headers: Record<string, string> = {}) =>
  app.inject({
    method: "POST",
    url,
    headers: { ...CLIENT, "content-type": "application/json", ...headers },
    payload,
  });

interface Route {
  name: string;
  /** The table the route writes, and its column holding the mail's address. */
  table: string;
  column: string;
  /** A fresh address each time, and whatever the route needs to exist for it. */
  prepare: () => Promise<string>;
  call: (email: string) => ReturnType<typeof post>;
  status: number;
  /** What the caller is told when the transaction fails. */
  failedStatus: number;
  kind: string;
  /** `URGENT_MAIL_PRIORITY` for a mail somebody is waiting for, else 0. */
  priority: number;
}

const freshAddress = async () => `${uniq("ny")}@example.test`;
const knownAddress = async () => (await createUser({ active: true, name: "Kendt Bruger" })).email;
const inactiveAddress = async () => (await createUser({ active: false, name: "Halvt Oprettet" })).email;
/** Sign up through the group's open link, as whoever holds the link. */
const signUpThroughLink = (email: string) =>
  post(`/api/v1/invite-links/token/${linkToken}/registrations`, {
    email,
    firstName: "Ny",
    lastName: "Via Link",
  });

const ROUTES: Route[] = [
  {
    name: "POST /groups/{id}/invites",
    table: "invites",
    column: "email",
    prepare: freshAddress,
    call: (email) =>
      post(`/api/v1/groups/${group.id}/invites`, { email }, {
        cookie: ownerCookie,
        "idempotency-key": uniq("inv"),
      }),
    status: 201,
    failedStatus: 500,
    kind: "invite",
    priority: 0,
  },
  {
    name: "POST /password-resets",
    table: "email_tokens",
    column: "email",
    prepare: knownAddress,
    call: (email) => post("/api/v1/password-resets", { login: email }),
    status: 202,
    // "Always 202": a failure must not tell a known address from an unknown one.
    failedStatus: 202,
    kind: "password_reset",
    priority: 10,
  },
  {
    name: "POST /login-codes",
    table: "email_tokens",
    column: "email",
    prepare: knownAddress,
    call: (email) => post("/api/v1/login-codes", { email }),
    status: 202,
    failedStatus: 202,
    kind: "login_code",
    priority: 10,
  },
  {
    name: "POST /group-creation-requests",
    table: "group_creation_requests",
    column: "creator_email",
    prepare: freshAddress,
    call: (email) =>
      post("/api/v1/group-creation-requests", {
        firstName: "Mette",
        lastName: "Hansen",
        email,
        groupName: uniq("Familien"),
        groupDescription: "Hele familien.",
        privacyLevel: "secret_group",
      }),
    status: 202,
    failedStatus: 500,
    kind: "group_creation_confirm",
    priority: 10,
  },
  {
    // `signUpThroughLink`, the branch that creates the account.
    name: "POST /invite-links/token/{token}/registrations, a new address",
    table: "email_tokens",
    column: "email",
    prepare: freshAddress,
    call: signUpThroughLink,
    status: 202,
    failedStatus: 500,
    kind: "group_link_activation",
    priority: 10,
  },
  {
    // The branch that finds a half-finished account and mails it a new link.
    name: "POST /invite-links/token/{token}/registrations, an inactive account",
    table: "email_tokens",
    column: "email",
    prepare: inactiveAddress,
    call: signUpThroughLink,
    status: 202,
    failedStatus: 500,
    kind: "group_link_activation",
    priority: 10,
  },
];

const rowsFor = async (route: Route, email: string) =>
  (await admin.unsafe(`SELECT 1 FROM ${route.table} WHERE ${route.column} = $1`, [email])).length;

/** At COMMIT, inside the transaction: `body` decides whether the row may stay. */
async function atCommit(route: Route, body: string): Promise<void> {
  await admin.unsafe(`
    CREATE OR REPLACE FUNCTION mail_in_tx_probe() RETURNS trigger
      LANGUAGE plpgsql SECURITY DEFINER AS $$
    BEGIN
      ${body}
      RETURN NULL;
    END $$;
    DROP TRIGGER IF EXISTS mail_in_tx_probe ON ${route.table};
    CREATE CONSTRAINT TRIGGER mail_in_tx_probe AFTER INSERT ON ${route.table}
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION mail_in_tx_probe('${route.column}');`);
}

beforeAll(async () => {
  await startNotificationJobs({ work: false });
  app = await buildServer();
  await app.ready();
  const owner = await createUser({ name: "Ejer" });
  ownerCookie = await signIn(owner.id);
  group = await createGroup({ privacyLevel: "public_group", slug: uniq("post") });
  await createMembership(owner.id, group.id, { role: "admin" });
  const link = await post(`/api/v1/groups/${group.id}/invite-link`, {}, { cookie: ownerCookie });
  const shown = await post(`/api/v1/invite-links/${link.json().data.id}/link`, {}, { cookie: ownerCookie });
  linkToken = (shown.json().data.url as string).split("/").pop()!;
}, 60_000);

beforeEach(async () => {
  resetAuthRateLimits();
  await admin`DELETE FROM ${jobTable}`;
});

afterEach(async () => {
  for (const table of new Set(ROUTES.map((r) => r.table))) {
    await admin.unsafe(`DROP TRIGGER IF EXISTS mail_in_tx_probe ON ${table}`);
  }
  await admin.unsafe(`DROP FUNCTION IF EXISTS mail_in_tx_probe()`);
});

afterAll(async () => {
  await app.close();
  await stopNotificationJobs();
}, 60_000);

describe.each(ROUTES)("$name", (route) => {
  it("committed: the row and exactly one job, holding the composed mail", async () => {
    const email = await route.prepare();
    const res = await route.call(email);
    expect(res.statusCode).toBe(route.status);

    expect(await rowsFor(route, email)).toBe(1);
    const jobs = await mailJobs(email);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.data.kind).toBe(route.kind);
    expect(jobs[0]!.priority).toBe(route.priority);
    // A whole message, as before: the handler that sends it needs nothing else.
    expect(jobs[0]!.data.subject).not.toBe("");
    expect(jobs[0]!.data.text).not.toBe("");
    expect(jobs[0]!.data.html).not.toBe("");
  });

  it("there is no moment at which the row is committed and its mail is not queued", async () => {
    const email = await route.prepare();
    await atCommit(
      route,
      `IF NOT EXISTS (
         SELECT 1 FROM ${schema}.job_common
          WHERE name = '${QUEUES.mail}' AND data->>'to' = to_jsonb(NEW)->>TG_ARGV[0]
       ) THEN
         RAISE EXCEPTION 'the row is committing and its mail job is not there';
       END IF;`,
    );

    const res = await route.call(email);
    expect(res.statusCode).toBe(route.status);
    expect(await rowsFor(route, email)).toBe(1);
    expect(await mailJobs(email)).toHaveLength(1);
  });

  it("a failure after the row and the job are written leaves neither", async () => {
    const email = await route.prepare();
    await atCommit(route, `RAISE EXCEPTION 'injected: refused at commit';`);

    const res = await route.call(email);
    expect(res.statusCode).toBe(route.failedStatus);
    expect(await rowsFor(route, email)).toBe(0);
    expect(await mailJobs(email)).toEqual([]);
  });
});

/** The queue's table refuses every insert, as if pg-boss's schema were broken. */
async function withQueueDown<T>(run: () => Promise<T>): Promise<T> {
  await admin.unsafe(`
    CREATE OR REPLACE FUNCTION mail_queue_down() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'injected: the queue is down'; END $$;
    DROP TRIGGER IF EXISTS mail_queue_down ON ${schema}.job_common;
    CREATE TRIGGER mail_queue_down BEFORE INSERT ON ${schema}.job_common
      FOR EACH ROW EXECUTE FUNCTION mail_queue_down();`);
  try {
    return await run();
  } finally {
    await admin.unsafe(`
      DROP TRIGGER IF EXISTS mail_queue_down ON ${schema}.job_common;
      DROP FUNCTION IF EXISTS mail_queue_down();`);
  }
}

const strip = (text: string) => text.replace(/"requestId":"[^"]*"/, '"requestId":"*"');

describe("POST /password-resets and POST /login-codes: always 202, but not for everything", () => {
  const ASKS = [
    ["/api/v1/password-resets", (email: string) => ({ login: email })],
    ["/api/v1/login-codes", (email: string) => ({ email })],
  ] as const;

  it.each(ASKS)("%s with the queue down answers a known and an unknown address alike", async (url, body) => {
    const known = await knownAddress();
    // Only a known address gets as far as the queue.
    await withQueueDown(async () => {
      const forKnown = await post(url, body(known));
      const forUnknown = await post(url, body(await freshAddress()));
      expect(forKnown.statusCode).toBe(202);
      expect(forUnknown.statusCode).toBe(202);
      expect(strip(forKnown.body)).toBe(strip(forUnknown.body));
    });
    // And the token went with the mail: nothing half-done is left behind.
    expect((await admin`SELECT 1 FROM email_tokens WHERE email = ${known}`).length).toBe(0);
  });

  /**
   * A failure BEFORE the address is known to be an account fails both kinds
   * of address the same way, so it tells nobody anything, and it must stay
   * an error: "we have sent a code" during a database outage is a lie.
   */
  it.each(ASKS)("%s when the account lookup itself fails is an error for both", async (url, body) => {
    const known = await knownAddress();
    const unknown = await freshAddress();
    // The lookup's own statement fails: the column it reads is not there.
    await admin.unsafe(`ALTER TABLE users RENAME COLUMN email TO email_gone`);
    try {
      const forKnown = await post(url, body(known));
      const forUnknown = await post(url, body(unknown));
      expect(forKnown.statusCode).toBe(500);
      expect(forUnknown.statusCode).toBe(500);
    } finally {
      await admin.unsafe(`ALTER TABLE users RENAME COLUMN email_gone TO email`);
    }
  });
});

describe("POST /events/{id}/signups with the queue down", () => {
  it("answers an address it would mail like the one address it never mails", async () => {
    const created = await post(
      "/api/v1/events",
      {
        title: uniq("tilmelding"),
        startsAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
        groupIds: [group.id],
        isPublic: true,
        openSignup: true,
        signupGroupId: group.id,
      },
      { cookie: ownerCookie, "idempotency-key": uniq("ev") },
    );
    expect(created.statusCode).toBe(201);
    const url = `/api/v1/events/${created.json().data.id}/signups`;
    const form = (email: string) => ({ email, firstName: "Ny", lastName: "Deltager" });
    // A deleted account still holds its address, and gets no mail.
    const deleted = (await createUser({ name: "Slettet", deletedAt: new Date() })).email;

    await withQueueDown(async () => {
      const mailed = await post(url, form(await knownAddress()));
      const never = await post(url, form(deleted));
      expect(never.statusCode).toBe(202);
      expect(mailed.statusCode).toBe(202);
      expect(strip(mailed.body)).toBe(strip(never.body));
    });
  });
});

describe("POST /invite-links/token/{token}/registrations, an address that has an account", () => {
  it("writes nothing but the mail, once", async () => {
    const email = await knownAddress();
    expect((await signUpThroughLink(email)).statusCode).toBe(202);
    const jobs = await mailJobs(email);
    expect(jobs.map((job) => job.data.kind)).toEqual(["group_link_existing_user"]);
  });
});

describe("POST /me/email-change/confirm", () => {
  it("a queue that cannot take the notice leaves the address unchanged and the code unspent", async () => {
    const password = "hemmeligt-og-langt-123";
    const user = await createUser({
      active: true,
      name: "Skifter Adresse",
      passwordAlgorithm: "argon2id",
      passwordHash: await hashPassword(password),
    });
    const cookie = await signIn(user.id);
    const next = await freshAddress();
    const emailOf = async () =>
      (await admin<{ email: string }[]>`SELECT email FROM users WHERE id = ${user.id}`)[0]!.email;

    const asked = await post("/api/v1/me/email-change", { email: next, currentPassword: password }, { cookie });
    expect(asked.statusCode).toBe(202);
    const code = /^(\d{6})$/m.exec((await mailJobs(next))[0]!.data.text)![1]!;

    const failed = await withQueueDown(() => post("/api/v1/me/email-change/confirm", { code }, { cookie }));
    expect(failed.statusCode).toBe(500);
    expect(await emailOf()).toBe(user.email);
    expect(await mailJobs(user.email)).toEqual([]);

    // Nothing was spent, so the same code works once the queue is back.
    const done = await post("/api/v1/me/email-change/confirm", { code }, { cookie });
    expect(done.statusCode).toBe(200);
    expect(await emailOf()).toBe(next);
    expect((await mailJobs(user.email)).map((job) => job.data.kind)).toEqual(["email_changed"]);
  });
});
