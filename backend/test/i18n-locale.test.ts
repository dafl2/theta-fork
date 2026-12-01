import v8 from "node:v8";
import vm from "node:vm";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { currentLocale, t, withLocale } from "../src/lib/i18n.ts";
import problemMessages from "../src/messages/problems.ts";
import { buildServer } from "../src/server.ts";
import { CLIENT_HEADER, PASSWORD, as, createSignedInUser, signIn } from "./auth-helpers.ts";
import { admin, closeFactories, createGroup, createMembership, createUser, uniq } from "./factories.ts";
import { signIn as sessionFor } from "./groups-factories.ts";
import { installMailOutbox, restoreMailOutbox } from "./mail-helpers.ts";

/**
 * THE REQUEST'S LANGUAGE (docs/i18n/README.md): the signed-in user's
 * `users.locale` → the `theta_locale` cookie → Danish, through `AsyncLocalStorage`.
 *
 * ALS and Fastify's hook chain are easy to get subtly wrong — the body parser
 * resumes the chain from the socket's context, not the request's — so the
 * mechanism is proven over a REAL SOCKET with a JSON body, not only through
 * `inject`, for the handler, the serializer hooks and the error handler.
 */

let app: FastifyInstance;
let base: string;
const seen: Record<string, string[]> = {};
const record = (key: string) => {
  (seen[key] ??= []).push(currentLocale());
};

/** What a continuation scheduled by a request saw, after its response. */
const later: Record<string, string> = {};
/** Requests the garbage collector has reclaimed, by probe id. */
const collected = new Set<string>();
const release: Record<string, () => void> = {};
const registry = new FinalizationRegistry<string>((id) => collected.add(id));
v8.setFlagsFromString("--expose-gc");
const gc = vm.runInNewContext("gc") as () => void;

beforeAll(async () => {
  app = await buildServer();
  // A probe on the root, so every stage a request passes through can say
  // which locale it saw.
  await app.register(async (scope) => {
    scope.addHook("preHandler", async () => record("preHandler"));
    scope.addHook("preSerialization", async (_req, _reply, payload) => {
      record("preSerialization");
      return payload;
    });
    scope.addHook("onSend", async (_req, _reply, payload) => {
      record("onSend");
      return payload;
    });
    scope.post("/i18n-probe", async (request) => {
      record("handler");
      await new Promise((resolve) => setTimeout(resolve, 5));
      record("handler-after-await");
      if ((request.body as { fail?: boolean }).fail) throw new Error("boom");
      return { locale: currentLocale(), notFound: t(problemMessages).notFound };
    });
    // Leaves a continuation in the request's async context, the way a lazily
    // created mail transport does, and answers at once. It runs when the test
    // releases it — a latch, not a clock, so a slow machine can't reorder it.
    scope.get("/i18n-later", async (request) => {
      const id = (request.query as { id: string }).id;
      registry.register(request, id);
      void new Promise<void>((resolve) => (release[id] = resolve)).then(() => {
        later[id] = currentLocale();
      });
      return { ok: true };
    });
  });
  await app.listen({ port: 0, host: "127.0.0.1" });
  const address = app.server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  base = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await app.close();
  await closeFactories();
});

type Json = any;

function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  return fetch(`${base}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...CLIENT_HEADER, ...headers },
    body: JSON.stringify(body),
  });
}

describe("lib/i18n", () => {
  it("is Danish outside any scope, and withLocale scopes across awaits", async () => {
    expect(currentLocale()).toBe("da");
    const inside = await withLocale("en", async () => {
      await new Promise((resolve) => setTimeout(resolve, 1));
      return currentLocale();
    });
    expect(inside).toBe("en");
    expect(withLocale(null, () => currentLocale())).toBe("da");
    expect(currentLocale()).toBe("da");
  });
});

describe("the locale reaches every stage of a real request", () => {
  it("handler, hooks and serializer, over a socket, with a parsed body", async () => {
    for (const key of Object.keys(seen)) delete seen[key];
    const res = await post("/i18n-probe", { fail: false }, { cookie: "theta_locale=en" });
    expect(res.status).toBe(200);
    expect((await res.json() as Json)).toEqual({ locale: "en", notFound: "Not found." });
    expect(seen).toEqual({
      preHandler: ["en"],
      handler: ["en"],
      "handler-after-await": ["en"],
      preSerialization: ["en"],
      onSend: ["en"],
    });
  });

  it("…including a body that arrives in many chunks, after the hooks ran", async () => {
    for (const key of Object.keys(seen)) delete seen[key];
    const res = await post(
      "/i18n-probe",
      { padding: "x".repeat(3 * 1024 * 1024) },
      { cookie: "theta_locale=en" },
    );
    expect(res.status).toBe(200);
    expect(((await res.json() as Json)).locale).toBe("en");
    expect(seen.handler).toEqual(["en"]);
  });

  it("the error handler answers in the request's locale", async () => {
    const res = await post("/i18n-probe", { fail: true }, { cookie: "theta_locale=en" });
    expect(res.status).toBe(500);
    expect(((await res.json() as Json)).error).toBe("A server error occurred.");
  });

  it("a body the parser rejects is refused in the request's locale", async () => {
    const res = await fetch(`${base}/api/v1/sessions`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: "theta_locale=en", ...CLIENT_HEADER },
      body: "{not json",
    });
    expect(res.status).toBe(400);
    const body = (await res.json() as Json);
    expect(body.error.code).toBe("badRequest");
    expect(body.error.message).not.toMatch(/[æøå]|Ugyldig/);
  });

  it("an invalid cookie is ignored", async () => {
    const res = await post("/i18n-probe", {}, { cookie: "theta_locale=de" });
    expect(((await res.json() as Json)).locale).toBe("da");
  });

  it("a keep-alive socket does not carry one request's locale into the next", async () => {
    const en = await post("/i18n-probe", {}, { cookie: "theta_locale=en" });
    expect(((await en.json() as Json)).locale).toBe("en");
    const plain = await post("/i18n-probe", {});
    expect(((await plain.json() as Json)).locale).toBe("da");
  });
});

describe("after the response", () => {
  it("a continuation still gets the request's locale, and the request is not kept alive", async () => {
    const id = uniq("later");
    const res = await fetch(`${base}/i18n-later?id=${id}`, { headers: { cookie: "theta_locale=en" } });
    expect(res.status).toBe(200);
    await res.json();

    // The continuation (and with it the scope) is still pending, yet the request goes.
    for (let i = 0; i < 20 && !collected.has(id); i++) {
      gc();
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(collected.has(id)).toBe(true);
    expect(later[id]).toBeUndefined();

    release[id]!();
    await new Promise((resolve) => setImmediate(resolve));
    expect(later[id]).toBe("en");
  });
});

describe("API problems follow the locale", () => {
  it("(a) theta_locale=en → a Problem's message is English", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/notifications",
      headers: { cookie: "theta_locale=en" },
    });
    expect(res.statusCode).toBe(401);
    expect(res.json().error).toMatchObject({
      code: "unauthenticated",
      message: "You need to sign in.",
    });
  });

  it("(a) a Problem thrown by a handler after the body is parsed, over a socket", async () => {
    const res = await fetch(`${base}/api/v1/sessions`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: "theta_locale=en", ...CLIENT_HEADER },
      body: JSON.stringify({ login: "nobody@example.test", password: "wrong-password-123" }),
    });
    expect(res.status).toBe(401);
    expect(((await res.json() as Json)).error.message).toBe("Wrong username or password.");
  });

  it("(b) users.locale = en, no cookie → English", async () => {
    const user = await createSignedInUser();
    await admin`UPDATE users SET locale = 'en' WHERE id = ${user.id}`;
    const session = await signIn(app, user.email, PASSWORD);
    const res = await as(app, session, { method: "GET", url: "/api/v1/groups/999999999" });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.message).toBe("Not found.");
  });

  it("(b) users.locale wins over the cookie", async () => {
    const user = await createSignedInUser();
    await admin`UPDATE users SET locale = 'en' WHERE id = ${user.id}`;
    const session = await signIn(app, user.email, PASSWORD);
    const res = await as(app, { cookie: `${session.cookie}; theta_locale=da` }, {
      method: "GET",
      url: "/api/v1/groups/999999999",
    });
    expect(res.json().error.message).toBe("Not found.");
  });

  it("(b) no users.locale → the cookie", async () => {
    const user = await createSignedInUser();
    const session = await signIn(app, user.email, PASSWORD);
    const res = await as(app, { cookie: `${session.cookie}; theta_locale=en` }, {
      method: "GET",
      url: "/api/v1/groups/999999999",
    });
    expect(res.json().error.message).toBe("Not found.");
  });

  it("(c) no cookie, no users.locale → Danish, unchanged", async () => {
    const anon = await app.inject({ method: "GET", url: "/api/v1/notifications" });
    expect(anon.json().error.message).toBe("Du skal være logget ind.");

    const user = await createSignedInUser();
    const session = await signIn(app, user.email, PASSWORD);
    const res = await as(app, session, { method: "GET", url: "/api/v1/groups/999999999" });
    expect(res.json().error.message).toBe("Blev ikke fundet.");
  });

  it("(c) signed out, no cookie → Danish; the cookie still speaks for the signed-out", async () => {
    const login = (cookie?: string) =>
      app.inject({
        method: "POST",
        url: "/api/v1/sessions",
        headers: { ...CLIENT_HEADER, ...(cookie ? { cookie } : {}) },
        payload: { login: `${uniq("nobody")}@example.test`, password: "wrong-password" },
      });
    const da = await login();
    expect(da.statusCode).toBe(401);
    expect(da.json().error.message).toBe("Forkert brugernavn eller adgangskode.");
    const en = await login("theta_locale=en");
    expect(en.json().error.message).toBe("Wrong username or password.");
  });

  it("(d) Zod's own messages are English in an English request", async () => {
    const user = await createSignedInUser();
    const session = await signIn(app, user.email, PASSWORD);
    const en = await as(app, { cookie: `${session.cookie}; theta_locale=en` }, {
      method: "PATCH",
      url: "/api/v1/me",
      payload: { bioText: 42 },
    });
    expect(en.statusCode).toBe(422);
    const enBody = en.json().error;
    expect(enBody.message).toBe("Invalid fields.");
    expect(enBody.fields[0].path).toBe("bioText");
    expect(enBody.fields[0].message).toMatch(/^Invalid input: expected string/);

    const da = await as(app, session, {
      method: "PATCH",
      url: "/api/v1/me",
      payload: { bioText: 42 },
    });
    expect(da.json().error.message).toBe("Ugyldige felter.");
    expect(da.json().error.fields[0].message).not.toMatch(/Invalid input/);
  });
});

describe("PATCH /me locale", () => {
  it("(e) round-trips, null clears, and anything else is refused", async () => {
    const user = await createSignedInUser();
    const session = await signIn(app, user.email, PASSWORD);

    const initial = await as(app, session, { method: "GET", url: "/api/v1/me" });
    expect(initial.json().data.locale).toBeNull();

    const set = await as(app, session, { method: "PATCH", url: "/api/v1/me", payload: { locale: "en" } });
    expect(set.statusCode).toBe(200);
    expect(set.json().data.locale).toBe("en");
    const read = await as(app, session, { method: "GET", url: "/api/v1/me" });
    expect(read.json().data.locale).toBe("en");

    // The very next request is English, with no cookie.
    const problem = await as(app, session, { method: "GET", url: "/api/v1/groups/999999999" });
    expect(problem.json().error.message).toBe("Not found.");

    const untouched = await as(app, session, { method: "PATCH", url: "/api/v1/me", payload: { bioText: "hej" } });
    expect(untouched.json().data.locale).toBe("en");

    const cleared = await as(app, session, { method: "PATCH", url: "/api/v1/me", payload: { locale: null } });
    expect(cleared.json().data.locale).toBeNull();

    const bad = await as(app, session, { method: "PATCH", url: "/api/v1/me", payload: { locale: "de" } });
    expect(bad.statusCode).toBe(422);
  });

  it("(e) a new language answers in itself, not the account's old one", async () => {
    const user = await createSignedInUser();
    const session = await signIn(app, user.email, PASSWORD);
    const res = await as(app, session, {
      method: "PATCH",
      url: "/api/v1/me",
      payload: { locale: "en", avatarUploadId: 999999999 },
    });
    expect(res.statusCode).toBe(422);
    expect(res.json().error.message).toBe("The file belongs to another user.");
    expect(res.json().error.fields[0].message).toBe("The file belongs to another user.");

    // Clearing the choice answers in the cookie's language, not the old one.
    await admin`UPDATE users SET locale = 'en' WHERE id = ${user.id}`;
    const cleared = await as(app, session, {
      method: "PATCH",
      url: "/api/v1/me",
      payload: { locale: null, avatarUploadId: 999999999 },
    });
    expect(cleared.json().error.message).toBe("Filen tilhører en anden bruger.");
  });
});

describe("signup stores no language, but answers in the page's", () => {
  it("an open-link signup with theta_locale=en stores null, and its activation mail is English", async () => {
    const outbox = installMailOutbox();
    try {
      const owner = await createUser({ name: "Ejer" });
      const group = await createGroup({ privacyLevel: "private_group", slug: uniq("i18n-link") });
      await createMembership(owner.id, group.id, { role: "admin" });
      const ownerCookie = await sessionFor(owner.id);
      const headers = { cookie: ownerCookie, ...CLIENT_HEADER };
      const created = await app.inject({ method: "POST", url: `/api/v1/groups/${group.slug}/invite-link`, headers });
      expect(created.statusCode).toBe(201);
      const link = await app.inject({
        method: "POST",
        url: `/api/v1/invite-links/${created.json().data.id}/link`,
        headers,
      });
      const token = String(link.json().data.url).split("/").pop();

      for (const locale of ["en", "xx"] as const) {
        const email = `${uniq("ny")}@example.com`;
        const res = await app.inject({
          method: "POST",
          url: `/api/v1/invite-links/token/${token}/registrations`,
          headers: { ...CLIENT_HEADER, cookie: `theta_locale=${locale}` },
          payload: { email, firstName: "Nye", lastName: "Nabo" },
        });
        expect(res.statusCode).toBe(202);
        const [row] = await admin<{ locale: string | null }[]>`SELECT locale FROM users WHERE email = ${email}`;
        // Only the setting stores a language; a signup never does.
        expect(row!.locale).toBeNull();
        const [mail] = outbox.to(email);
        expect(mail!.subject).toBe(
          locale === "en"
            ? `Choose a password and join ${group.name}`
            : `Vælg en adgangskode og bliv medlem af ${group.name}`,
        );
      }
    } finally {
      restoreMailOutbox();
    }
  });
});

describe("an invitation to an address with no account", () => {
  it("is written in the inviter's language", async () => {
    const outbox = installMailOutbox();
    try {
      const owner = await createUser({ name: "Ejer" });
      const group = await createGroup({ privacyLevel: "private_group", slug: uniq("i18n-invite") });
      await createMembership(owner.id, group.id, { role: "admin" });
      const ownerCookie = await sessionFor(owner.id);

      for (const locale of ["en", "da"] as const) {
        const email = `${uniq("ny")}@example.com`;
        const res = await app.inject({
          method: "POST",
          url: `/api/v1/groups/${group.slug}/invites`,
          headers: {
            ...CLIENT_HEADER,
            cookie: `${ownerCookie}; theta_locale=${locale}`,
            "idempotency-key": crypto.randomUUID(),
          },
          payload: { email },
        });
        expect(res.statusCode).toBe(201);
        const [mail] = outbox.to(email);
        expect(mail!.subject).toBe(
          locale === "en" ? `You're invited to ${group.name}` : `Du er inviteret til ${group.name}`,
        );
      }
    } finally {
      restoreMailOutbox();
    }
  });
});
