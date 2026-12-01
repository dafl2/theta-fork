import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resetConfig } from "../src/config.ts";
import { notificationsRepo } from "../src/data/index.ts";
import { disableApp, enableApp } from "../src/modules/interop/admin.ts";
import { RecordingQueue, setJobQueue } from "../src/modules/notifications/queue.ts";
import { buildServer } from "../src/server.ts";
import { as, createSignedInUser, signIn, type Session } from "./auth-helpers.ts";
import { admin, createMembership, type SeededGroup, type SeededUser } from "./factories.ts";
import {
  FRONTEND,
  restoreEnv,
  FakeAppWebhook,
  appCall,
  appToken,
  card,
  createConnectedApp,
  installedGroup,
  setWebhookUrl,
  type SeededApp,
} from "./interop-app-fixtures.ts";

/**
 * A BUTTON ON AN APP'S CARD (contracts §4.2, task T4): the browser posts to
 * Theta with its session, Theta sends the app a signed `dk.theta.card.action`
 * and waits (5 s) for the new card. The fake webhook below checks every
 * signature with the app's secret, as the real receiver does.
 */

const saved = { THETA_INTEROP: process.env.THETA_INTEROP, FRONTEND_URL: process.env.FRONTEND_URL };

let server: FastifyInstance;
let vores: SeededApp;
let token: string;
let group: SeededGroup;
let formand: SeededUser;
let member: SeededUser;
let formandSession: Session;
let memberSession: Session;
const hook = new FakeAppWebhook(() => vores.webhookSecret);

beforeAll(async () => {
  process.env.THETA_INTEROP = "1";
  process.env.FRONTEND_URL = FRONTEND;
  resetConfig();
  setJobQueue(new RecordingQueue());
  await hook.start();
  server = await buildServer();

  vores = await createConnectedApp({ name: "Vores DN" });
  await setWebhookUrl(vores.id, hook.url);
  token = await appToken(server, vores);
  group = await installedGroup(vores, { name: "DN Testby" });
  formand = await createSignedInUser({ name: "Jens Møller" });
  member = await createSignedInUser({ name: "Karen Holm" });
  await createMembership(formand.id, group.id);
  await createMembership(member.id, group.id);
  formandSession = await signIn(server, formand.email);
  memberSession = await signIn(server, member.email);
});

afterAll(async () => {
  await server.close();
  await hook.stop();
  restoreEnv(saved);
  resetConfig();
});

beforeEach(() => {
  hook.received.length = 0;
  hook.reply = () => ({ status: 200, body: { ok: true } });
});

/** A post by the app carrying a card whose "approve" is the formand's alone. */
async function approvalPost() {
  const c = card({
    actions: [
      { id: "endorse", label: "Tilslut mig", style: "secondary" },
      { id: "approve", label: "Godkend og send", style: "primary", audience: [String(formand.id)], confirm: "Godkend?" },
    ],
  });
  const res = await appCall(server, token, "POST", "/posts", {
    group: group.slug,
    author: { type: "app" },
    title: "Høringssvar til godkendelse",
    body: "Se kortet.",
    card: c,
  });
  expect(res.statusCode, res.body).toBe(201);
  return { postId: Number(res.json().id), card: c };
}

function press(session: Session | null, postId: number, actionId: string, headers: Record<string, string> = {}) {
  return as(server, session, {
    method: "POST",
    url: `/api/v1/posts/${postId}/card/actions/${actionId}`,
    headers,
  });
}

async function storedCard(postId: number) {
  const [row] = await admin<{ card: Record<string, unknown>; version: number }[]>`
    SELECT card, version FROM app_cards WHERE post_id = ${postId}`;
  return row!;
}

describe("POST /posts/{postId}/card/actions/{actionId}", () => {
  it("sends a signed dk.theta.card.action, stores the app's new card and returns it with the message", async () => {
    const { postId, card: c } = await approvalPost();
    hook.reply = (event) => ({
      status: 200,
      body: {
        card: { ...c, title: "Godkendt", badge: { text: "Sendt", tone: "success" }, actions: [] },
        message: `Godkendt af ${(event.data.user as { name: string }).name}`,
      },
    });

    const res = await press(formandSession, postId, "approve");
    expect(res.statusCode, res.body).toBe(200);
    const { data } = res.json();
    expect(data.message).toBe("Godkendt af Jens Møller");
    expect(data.appCard).toMatchObject({ externalId: c.externalId, title: "Godkendt", badge: { text: "Sendt", tone: "success" }, actions: [] });

    expect(hook.received).toHaveLength(1);
    const got = hook.received[0]!;
    expect(got.signatureOk).toBe(true);
    expect(got.contentType).toBe("application/cloudevents+json; charset=utf-8");
    expect(got.event).toMatchObject({
      specversion: "1.0",
      type: "dk.theta.card.action",
      source: FRONTEND,
      datacontenttype: "application/json",
    });
    expect(got.event.data).toEqual({
      cardExternalId: c.externalId,
      actionId: "approve",
      postId: String(postId),
      user: { sub: String(formand.id), name: "Jens Møller" },
    });

    const stored = await storedCard(postId);
    expect(stored.card.title).toBe("Godkendt");
    expect(stored.version).toBe(2);
    const feed = await as(server, memberSession, { method: "GET", url: `/api/v1/groups/${group.id}/posts` });
    const post = (feed.json().data as Array<Record<string, any>>).find((p) => p.id === postId)!;
    expect(post.appCard.title).toBe("Godkendt");
  });

  it("passes the app's refusal through with its status and sentence, and leaves the card alone", async () => {
    const { postId } = await approvalPost();
    hook.reply = () => ({ status: 409, body: { message: "Allerede godkendt af Mette Lund" } });
    const res = await press(formandSession, postId, "approve");
    expect(res.statusCode, res.body).toBe(409);
    expect(res.json().error).toMatchObject({ code: "appRefused", message: "Allerede godkendt af Mette Lund" });
    expect((await storedCard(postId)).version).toBe(1);

    hook.reply = () => ({ status: 404, body: { error: { code: "unknown", message: "Vores DN kender ikke dette kort." } } });
    const gone = await press(formandSession, postId, "endorse");
    expect(gone.statusCode).toBe(404);
    expect(gone.json().error).toMatchObject({ code: "appRefused", message: "Vores DN kender ikke dette kort." });
  });

  it("shows the app's sentence for ANY 4xx, as a 409 when the status is not one the browser should act on", async () => {
    const { postId } = await approvalPost();
    for (const status of [410, 429, 401]) {
      hook.reply = () => ({ status, body: { message: `Svar ${status} fra appen` } });
      const res = await press(formandSession, postId, "approve");
      // A 401 or 429 passed on would read as "signed out" or "slow down" to Theta's own client.
      expect(res.statusCode, `${status}: ${res.body}`).toBe(409);
      expect(res.json().error).toMatchObject({ code: "appRefused", message: `Svar ${status} fra appen` });
    }
    // A refusal without a sentence is still a refusal, not silence.
    hook.reply = () => ({ status: 410, body: {} });
    const bare = await press(formandSession, postId, "approve");
    expect(bare.statusCode).toBe(409);
    expect(bare.json().error).toMatchObject({ code: "appRefused", message: "Vores DN afviste handlingen." });
    expect((await storedCard(postId)).version).toBe(1);
  });

  it("says the app did not answer on a 5xx, an invalid card, or a card for another externalId", async () => {
    const { postId, card: c } = await approvalPost();
    const replies = [
      { status: 500, body: { message: "boom" } },
      { status: 200, body: { card: { ...c, title: "" } } },
      { status: 200, body: { card: { ...c, externalId: "en-anden" } } },
      { status: 200, body: "not json" },
    ];
    for (const reply of replies) {
      hook.reply = () => reply;
      const res = await press(memberSession, postId, "endorse");
      expect(res.statusCode, JSON.stringify(reply)).toBe(502);
      expect(res.json().error).toMatchObject({ code: "appUnavailable", message: "Vores DN svarede ikke. Prøv igen." });
    }
    expect((await storedCard(postId)).version).toBe(1);
  });

  it("gives up after 5 seconds", async () => {
    const { postId } = await approvalPost();
    hook.reply = () => ({ status: 200, body: {}, delayMs: 6500 });
    const started = Date.now();
    const res = await press(memberSession, postId, "endorse");
    expect(res.statusCode).toBe(502);
    expect(res.json().error.message).toBe("Vores DN svarede ikke. Prøv igen.");
    expect(Date.now() - started).toBeLessThan(6500);
  }, 15_000);

  it("is a 403 for a button outside the viewer's audience — and the app hears nothing", async () => {
    const { postId } = await approvalPost();
    const res = await press(memberSession, postId, "approve");
    expect(res.statusCode, res.body).toBe(403);
    expect(res.json().error.code).toBe("forbidden");
    expect(hook.received).toHaveLength(0);
  });

  it("is a 404 for an unknown button and for a post without a card", async () => {
    const { postId } = await approvalPost();
    expect((await press(formandSession, postId, "nope")).statusCode).toBe(404);
    const plain = await appCall(server, token, "POST", "/posts", { group: group.slug, author: { type: "app" }, body: "Ingen kort" });
    expect((await press(formandSession, Number(plain.json().id), "approve")).statusCode).toBe(404);
    expect(hook.received).toHaveLength(0);
  });

  it("is a cookie-session mutation: 401 signed out, 403 without X-Theta-Client", async () => {
    const { postId } = await approvalPost();
    expect((await press(null, postId, "endorse")).statusCode).toBe(401);
    const noHeader = await server.inject({
      method: "POST",
      url: `/api/v1/posts/${postId}/card/actions/endorse`,
      headers: { cookie: formandSession.cookie },
    });
    expect(noHeader.statusCode).toBe(403);
    expect(noHeader.json().error.code).toBe("clientHeaderRequired");
    expect(hook.received).toHaveLength(0);
  });

  it("does not let a person press a button on a post they cannot see", async () => {
    const privateGroup = await installedGroup(vores, { privacyLevel: "private_group" });
    const c = card({ actions: [{ id: "endorse", label: "Tilslut mig", style: "secondary" }] });
    const res = await appCall(server, token, "POST", "/posts", { group: privateGroup.slug, author: { type: "app" }, body: "Hemmeligt", card: c });
    expect(res.statusCode, res.body).toBe(201);
    const outsider = await createSignedInUser({ name: "Uden For" });
    const session = await signIn(server, outsider.email);
    expect((await press(session, Number(res.json().id), "endorse")).statusCode).toBe(404);
    expect(hook.received).toHaveLength(0);
  });
});

describe("Indstillinger → Forbundne apps", () => {
  it("lists the viewer's live consents and revokes one", async () => {
    await admin`INSERT INTO connected_app_consents (user_id, app_id, scopes) VALUES (${formand.id}, ${vores.id}, ${["openid", "profile", "email"]})`;
    const list = await as(server, formandSession, { method: "GET", url: "/api/v1/me/connected-apps" });
    expect(list.statusCode, list.body).toBe(200);
    expect(list.json().data).toEqual([
      {
        app: {
          slug: vores.slug,
          name: "Vores DN",
          description: "En testapp",
          logoUrl: "https://app.example.test/logo.png",
          disabled: false,
        },
        scopes: ["openid", "profile", "email"],
        grantedAt: expect.any(String),
      },
    ]);
    // Somebody else's list is their own.
    const other = await as(server, memberSession, { method: "GET", url: "/api/v1/me/connected-apps" });
    expect(other.json().data).toEqual([]);

    const del = await as(server, formandSession, { method: "DELETE", url: `/api/v1/me/connected-apps/${vores.slug}` });
    expect(del.statusCode, del.body).toBe(204);
    const after = await as(server, formandSession, { method: "GET", url: "/api/v1/me/connected-apps" });
    expect(after.json().data).toEqual([]);
    const again = await as(server, formandSession, { method: "DELETE", url: `/api/v1/me/connected-apps/${vores.slug}` });
    expect(again.statusCode).toBe(404);

    // …and the app can no longer post as them.
    const asUser = await appCall(server, token, "POST", "/posts", {
      group: group.slug, author: { type: "user", sub: String(formand.id) }, body: "x",
    });
    expect(asUser.json().error.code).toBe("userNotEligible");
  });
});

describe("a disabled app (interop-admin disable app)", () => {
  async function feedPost(postId: number) {
    const feed = await as(server, formandSession, { method: "GET", url: `/api/v1/groups/${group.id}/posts` });
    expect(feed.statusCode, feed.body).toBe(200);
    return (feed.json().data as Array<Record<string, any>>).find((p) => p.id === postId)!;
  }

  it("draws its cards without buttons, refuses a press without asking the app, refuses its App API token, and stays in Forbundne apps — until enabled", async () => {
    const { postId, card: c } = await approvalPost();
    hook.reply = () => ({ status: 200, body: { card: { ...c, title: "Tilsluttet" } } });
    await admin`INSERT INTO connected_app_consents (user_id, app_id, scopes)
                VALUES (${formand.id}, ${vores.id}, ${["openid", "profile"]})
                ON CONFLICT (user_id, app_id) DO UPDATE SET revoked_at = NULL`;
    await notificationsRepo.withSystemData((ctx) => disableApp(ctx, vores.slug));
    try {
      const post = await feedPost(postId);
      expect(post.appCard.actions).toEqual([]);
      // The card and its "via" chip and logo stay.
      expect(post.appCard.app).toEqual({ name: "Vores DN", logoUrl: "https://app.example.test/logo.png" });
      expect(post.viaApp).toMatchObject({ name: "Vores DN", logoUrl: "https://app.example.test/logo.png" });

      const res = await press(formandSession, postId, "approve");
      expect(res.statusCode).toBe(502);
      expect(res.json().error).toMatchObject({ code: "appUnavailable", message: "Vores DN er slået fra lige nu." });
      expect(hook.received).toHaveLength(0);

      const api = await appCall(server, token, "GET", "/groups");
      expect(api.statusCode).toBe(401);
      expect(api.json().error.code).toBe("unauthenticated");

      const list = await as(server, formandSession, { method: "GET", url: "/api/v1/me/connected-apps" });
      expect(list.json().data).toEqual([
        expect.objectContaining({ app: expect.objectContaining({ slug: vores.slug, disabled: true }) }),
      ]);
    } finally {
      await notificationsRepo.withSystemData((ctx) => enableApp(ctx, vores.slug));
      await admin`DELETE FROM connected_app_consents WHERE user_id = ${formand.id} AND app_id = ${vores.id}`;
    }

    expect((await feedPost(postId)).appCard.actions.map((a: { id: string }) => a.id)).toEqual(["endorse", "approve"]);
    const pressed = await press(formandSession, postId, "endorse");
    expect(pressed.statusCode, pressed.body).toBe(200);
    expect(pressed.json().data.appCard.title).toBe("Tilsluttet");
    expect(hook.received).toHaveLength(1);
    expect((await appCall(server, token, "GET", "/groups")).statusCode).toBe(200);
  });
});
