import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildServer } from "../src/server.ts";
import { admin, closeFactories, createGroup, createMembership, createUser, uniq } from "./factories.ts";
import { signIn } from "./groups-factories.ts";
import { installMailOutbox, restoreMailOutbox, type MailOutbox } from "./mail-helpers.ts";

/**
 * The welcome screen — OSO-974, spec 2026-10-09 §2.
 *
 *  · WHO: a new account, never welcomed, in no group. Somebody who came in
 *    through a group's link is in that group and is never welcomed.
 *  · ONCE: the client that shows it stamps it, and `Me.welcome` is false on
 *    every client after.
 *  · WHAT: the inviter and their link's groups — and it stays answerable after
 *    the newcomer joins one of them, so the screen does not empty under them.
 */

let app: FastifyInstance;
let outbox: MailOutbox;
const CLIENT = { "x-theta-client": "theta-test/1.0" };

beforeAll(async () => {
  app = await buildServer();
  await app.ready();
  outbox = installMailOutbox();
});

afterAll(async () => {
  restoreMailOutbox();
  await app.close();
  await closeFactories();
});

function req(method: "GET" | "POST" | "PUT", url: string, cookie: string | null, body?: unknown) {
  return app.inject({
    method,
    url: `/api/v1${url}`,
    headers: { ...CLIENT, ...(cookie ? { cookie } : {}) },
    ...(body === undefined ? {} : { payload: body as object }),
  });
}
const dataOf = (res: { body: string }) => JSON.parse(res.body).data;
const cookieOf = (res: { headers: Record<string, unknown> }) =>
  String([res.headers["set-cookie"]].flat()[0]).split(";")[0]!;

/** Sign up through `token`, activate from the mail, and return the session cookie. */
async function signUpAndActivate(url: string, email: string) {
  await req("POST", url, null, { email, firstName: "Ny", lastName: "Her" });
  const token = outbox.to(email)[0]!.text.match(/\/login\/opret-konto\/([\w.]+)/)![1];
  const activated = await req("POST", "/registrations/activate", null, {
    token,
    password: "et-langt-nok-kodeord",
  });
  expect(activated.statusCode).toBe(200);
  expect(activated.json().data.user.welcome).toBeDefined();
  return { cookie: cookieOf(activated), me: activated.json().data.user };
}

describe("the welcome screen", () => {
  it("greets a newcomer from a personal link once, with the inviter and their groups", async () => {
    const inviter = await createUser({ name: "Mette Inviter" });
    const g = await createGroup({ privacyLevel: "public_group", name: uniq("Haven") });
    await createMembership(inviter.id, g.id);
    const mette = await signIn(inviter.id);
    const id = dataOf(await req("POST", "/me/invite-links", mette, { groupIds: [g.id] })).id;
    const token = dataOf(await req("POST", `/me/invite-links/${id}/link`, mette)).url.split("/").pop();

    const { cookie, me } = await signUpAndActivate(
      `/personal-invite-links/token/${token}/registrations`,
      `${uniq("ny")}@example.com`,
    );
    // The first sign-in finds them in no group: welcome them.
    expect(me.welcome).toBe(true);

    const welcome = dataOf(await req("GET", "/me/welcome", cookie));
    expect(welcome.inviter.name).toBe("Mette Inviter");
    expect(welcome.groups.map((x: { id: number }) => x.id)).toEqual([g.id]);

    // Joining from the screen does not take its content away.
    expect((await req("PUT", `/groups/${g.id}/membership`, cookie, {})).statusCode).toBe(201);
    expect(dataOf(await req("GET", "/me/welcome", cookie)).groups).toHaveLength(1);

    // Shown once, on every client: the stamp turns it off for good.
    expect((await req("POST", "/me/welcome/seen", cookie)).statusCode).toBe(204);
    expect((await req("POST", "/me/welcome/seen", cookie)).statusCode).toBe(204);
    await admin`DELETE FROM memberships WHERE group_id = ${g.id} AND user_id = ${me.id}`;
    expect(dataOf(await req("GET", "/me", cookie)).welcome).toBe(false);
  });

  it("does not greet somebody who came in through a group's link — they have a group", async () => {
    const owner = await createUser({ name: "Gruppe Ejer" });
    const g = await createGroup({ privacyLevel: "private_group", name: uniq("Klubben") });
    await createMembership(owner.id, g.id, { role: "admin" });
    const ownerCookie = await signIn(owner.id);
    const linkId = dataOf(await req("POST", `/groups/${g.id}/invite-link`, ownerCookie)).id;
    const url = dataOf(await req("POST", `/invite-links/${linkId}/link`, ownerCookie)).url as string;

    const { cookie, me } = await signUpAndActivate(
      `/invite-links/token/${url.split("/").pop()}/registrations`,
      `${uniq("gruppe")}@example.com`,
    );
    expect(me.welcome).toBe(false);
    // Nobody invited them personally, so there is nothing to show either.
    expect(dataOf(await req("GET", "/me/welcome", cookie))).toEqual({ inviter: null, groups: [] });
  });

  it("does not greet an account the migration marked as welcomed", async () => {
    const old = await createUser({ name: "Gammel Bruger" });
    await admin`UPDATE users SET welcomed_at = now() WHERE id = ${old.id}`;
    expect(dataOf(await req("GET", "/me", await signIn(old.id))).welcome).toBe(false);
  });
});
