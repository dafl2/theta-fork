import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { notificationsRepo } from "../src/data/index.ts";
import { resetNotificationsConfig } from "../src/modules/notifications/config.ts";
import { runPushJob } from "../src/modules/notifications/jobs.ts";
import { NOTIFICATION_TYPES } from "../src/modules/notifications/types.ts";
import { ANONYMOUS_DISPLAY_NAME } from "../src/lib/anonymous.ts";
import { withLocale } from "../src/lib/i18n.ts";
import { displayName, localStoredName } from "../src/modules/users/display-name.ts";
import { buildServer } from "../src/server.ts";
import { createSignedInUser, signIn } from "./auth-helpers.ts";
import { admin, closeFactories, createUser, type SeededUser } from "./factories.ts";

/**
 * THE LABELS THE SERVER WRITES ITSELF — "Anonym" for an anonymous author and
 * `Bruger {id}` for a person with no name — are UI text, so a push to an
 * English recipient says "Anonymous" and `User {id}`, and so does the bell's
 * sentence. They are translated where the sentence is rendered; the stored
 * `data.display_name` and the API's `actor.name` are unchanged.
 */

const realFetch = globalThis.fetch;
let expoBodies: { title: string; body: string }[] = [];

let english: SeededUser;
let danish: SeededUser;
let nameless: SeededUser;

beforeAll(async () => {
  resetNotificationsConfig();
  globalThis.fetch = (async (input: unknown, init?: { body?: unknown }) => {
    if (String(input).includes("exp.host")) {
      expoBodies.push(...(JSON.parse(String(init?.body)) as { title: string; body: string }[]));
    }
    return new Response(JSON.stringify({ data: [{ status: "ok", id: "t" }] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;

  english = await createUser({ name: "Emma" });
  danish = await createUser({ name: "Dorte" });
  nameless = await createUser({ name: null });
  await admin`UPDATE users SET locale = 'en' WHERE id = ${english.id}`;
  for (const user of [english, danish]) {
    await admin`
      INSERT INTO expo_push_subscriptions (user_id, expo_token)
      VALUES (${user.id}, ${`ExponentPushToken[labels-${user.id}]`})`;
  }
});

afterAll(async () => {
  globalThis.fetch = realFetch;
  resetNotificationsConfig();
  await notificationsRepo.closeSystemData();
  await closeFactories();
});

beforeEach(() => {
  expoBodies = [];
});

async function pushReply(
  userId: number,
  data: Record<string, string>,
  type: number = NOTIFICATION_TYPES.reply,
) {
  const rows = await admin<{ id: number }[]>`
    INSERT INTO notifications (user_id, notification_type, data)
    VALUES (${userId}, ${type}, ${JSON.stringify(data)}::jsonb)
    RETURNING id`;
  await runPushJob({ notificationId: Number(rows[0]!.id), userId });
  return expoBodies.at(-1)!;
}

describe("server-written labels in a push", () => {
  it("an anonymous author", async () => {
    const data = { display_name: "Anonym", excerpt: "Ja tak!" };
    expect((await pushReply(english.id, data)).title).toBe("Anonymous commented on your post");
    expect((await pushReply(danish.id, data)).title).toBe("Anonym kommenterede dit opslag");
  });

  it("a person with no name, as the actor and as a mention", async () => {
    const data = {
      display_name: `Bruger ${nameless.id}`,
      excerpt: `Spørg @[${nameless.id}]`,
    };
    const en = await pushReply(english.id, data);
    expect(en.title).toBe(`User ${nameless.id} commented on your post`);
    expect(en.body).toContain(`User ${nameless.id}`);

    const da = await pushReply(danish.id, data);
    expect(da.title).toBe(`Bruger ${nameless.id} kommenterede dit opslag`);
    expect(da.body).toContain(`Bruger ${nameless.id}`);
  });

  it("a spam report's excerpt is rendered from the stored names", async () => {
    const data = {
      display_name: "Bo",
      reported_display_name: `Bruger ${nameless.id}`,
      excerpt: `Bo har anmeldt Bruger ${nameless.id}`,
    };
    const report = (userId: number) => pushReply(userId, data, NOTIFICATION_TYPES.dmReport);
    expect((await report(english.id)).body).toBe(`Bo has reported User ${nameless.id}`);
    expect((await report(danish.id)).body).toBe(`Bo har anmeldt Bruger ${nameless.id}`);
    // A row without the names keeps the excerpt it was stored with.
    const bare = { excerpt: "Bo har anmeldt Ida" };
    expect((await pushReply(english.id, bare, NOTIFICATION_TYPES.dmReport)).body).toBe(
      "Bo har anmeldt Ida",
    );
  });

  it("a person's own name is left alone", async () => {
    const data = { display_name: "Bo", excerpt: "Ja tak!" };
    expect((await pushReply(english.id, data)).title).toBe("Bo commented on your post");
  });
});

describe("the labels themselves", () => {
  it("are Danish on the wire", () => {
    expect(ANONYMOUS_DISPLAY_NAME).toBe("Anonym");
    expect(displayName({ id: 42, name: null })).toBe("Bruger 42");
    expect(displayName({ id: 42, name: "  " })).toBe("Bruger 42");
  });

  it("are recognised exactly, and nothing else is touched", () => {
    const en = (label: string) => withLocale("en", () => localStoredName(label));
    expect(en("Anonym")).toBe("Anonymous");
    expect(en("Bruger 42")).toBe("User 42");
    expect(en("Bruger 042")).toBe("Bruger 042");
    expect(en("Bruger 42 Hansen")).toBe("Bruger 42 Hansen");
    expect(en("Ole Bruger 42")).toBe("Ole Bruger 42");
    expect(en("Bruger")).toBe("Bruger");
    expect(withLocale("da", () => localStoredName("Bruger 42"))).toBe("Bruger 42");
  });
});

describe("server-written labels in the bell", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildServer();
  });

  afterAll(async () => {
    await app.close();
  });

  it("follow the reader's language, like push and mail", async () => {
    const reader = await createSignedInUser({ name: "Rita" });
    const session = await signIn(app, reader.email);
    await admin`
      INSERT INTO notifications (user_id, notification_type, actor_id, data)
      VALUES
        (${reader.id}, ${NOTIFICATION_TYPES.reply}, ${null},
         ${JSON.stringify({ display_name: "Anonym" })}::jsonb),
        (${reader.id}, ${NOTIFICATION_TYPES.coComment}, ${nameless.id},
         ${JSON.stringify({ display_name: `Bruger ${nameless.id}` })}::jsonb),
        (${reader.id}, ${NOTIFICATION_TYPES.dmReport}, ${null},
         ${JSON.stringify({
           display_name: "Anonym",
           reported_display_name: "Bo",
           excerpt: "Anonym har anmeldt Bo",
         })}::jsonb)`;

    type Row = { text: string; excerpt: string | null; actor: { name: string } | null };
    const bell = async (cookie: string) => {
      const res = await app.inject({ method: "GET", url: "/api/v1/notifications", headers: { cookie } });
      expect(res.statusCode).toBe(200);
      const rows = res.json<{ data: Row[] }>().data;
      return { texts: rows.map((row) => `${row.text} | ${row.excerpt}`).sort(), rows };
    };

    const en = await bell(`${session.cookie}; theta_locale=en`);
    expect(en.texts).toEqual([
      "Anonymous commented on your post | null",
      "Spam report | Anonymous has reported Bo",
      `User ${nameless.id} also commented on a post you've commented on | null`,
    ]);
    // The wire value is the Danish label either way.
    expect(en.rows.find((row) => row.actor)?.actor?.name).toBe(`Bruger ${nameless.id}`);

    expect((await bell(session.cookie)).texts).toEqual([
      "Anonym kommenterede dit opslag | null",
      `Bruger ${nameless.id} kommenterede også et opslag du har kommenteret på | null`,
      "Spam-anmeldelse | Anonym har anmeldt Bo",
    ]);
  });
});

describe("the bell in the account's language", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildServer();
  });

  afterAll(async () => {
    await app.close();
  });

  /**
   * Native shares one cookie store with its web tabs, so a `theta_locale=da`
   * written there rides along on every API call. The account's choice wins.
   */
  it.each([
    ["kl", ["Bo-p illit ilanngussat oqaaseqarfigaa", "Eqimattami akuerineqarputit"]],
    ["en", ["Bo commented on your post", "You've been accepted into the group"]],
  ] as const)("a %s reader reads their own language, whatever the cookie says", async (locale, expected) => {
    const reader = await createSignedInUser({ name: "Rita" });
    await admin`UPDATE users SET locale = ${locale} WHERE id = ${reader.id}`;
    const session = await signIn(app, reader.email);
    await admin`
      INSERT INTO notifications (user_id, notification_type, actor_id, data)
      VALUES
        (${reader.id}, ${NOTIFICATION_TYPES.reply}, ${null}, ${JSON.stringify({ display_name: "Bo" })}::jsonb),
        (${reader.id}, ${NOTIFICATION_TYPES.membershipApproved}, ${null}, ${JSON.stringify({})}::jsonb)`;

    const res = await app.inject({
      method: "GET",
      url: "/api/v1/notifications",
      headers: { cookie: `${session.cookie}; theta_locale=da` },
    });
    expect(res.statusCode).toBe(200);
    const texts = res.json<{ data: { text: string }[] }>().data.map((row) => row.text).sort();
    expect(texts).toEqual([...expected].sort());
  });
});
