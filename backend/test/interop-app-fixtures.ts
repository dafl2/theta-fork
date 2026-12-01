import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { FastifyInstance } from "fastify";
import { expect } from "vitest";
import { verifySignature, type CloudEvent } from "../src/modules/interop/signature.ts";
import { encryptSecret, hashClientSecret } from "../src/modules/interop/secrets.ts";
import { admin, createGroup, createMembership, createUser, uniq, type SeededGroup } from "./factories.ts";

/**
 * Fixtures for the connected-app tests (contracts §4–§5, task T4): a
 * registered app with a bot account, a client-credentials token for it, and
 * a local HTTP server standing in for the app's webhook — which checks every
 * signature it receives against the app's secret, as the real receiver does.
 */

export const FRONTEND = "https://theta.example.test";

/** Put env vars back as they were — deleting the ones that were unset (assigning `undefined` would store "undefined"). */
export function restoreEnv(saved: Record<string, string | undefined>): void {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

export interface SeededApp {
  id: number;
  slug: string;
  name: string;
  clientId: string;
  clientSecret: string;
  webhookSecret: string;
  botUserId: number;
}

export async function createConnectedApp(opts: { name?: string; webhookUrl?: string | null } = {}): Promise<SeededApp> {
  const slug = uniq("app");
  const clientId = uniq("client");
  const clientSecret = randomBytes(24).toString("base64url");
  const webhookSecret = randomBytes(24).toString("base64url");
  const name = opts.name ?? "Vores DN";
  const bot = await createUser({ name, isBot: true, email: `app-${slug}@bots.theta.invalid` });
  const rows = await admin<{ id: string }[]>`
    INSERT INTO connected_apps (slug, name, description, logo_url, client_id, client_secret_hash,
                                redirect_uris, webhook_url, webhook_secret_enc, bot_user_id)
    VALUES (${slug}, ${name}, 'En testapp', 'https://app.example.test/logo.png', ${clientId},
            ${hashClientSecret(clientSecret)}, ${["https://app.example.test/auth/callback"]},
            ${opts.webhookUrl ?? null}, ${encryptSecret(webhookSecret)}, ${bot.id})
    RETURNING id`;
  return { id: Number(rows[0]!.id), slug, name, clientId, clientSecret, webhookSecret, botUserId: bot.id };
}

export async function setWebhookUrl(appId: number, url: string | null): Promise<void> {
  await admin`UPDATE connected_apps SET webhook_url = ${url} WHERE id = ${appId}`;
}

/** Install the app in a group, with its bot as an active member (what interop-admin does). */
export async function install(app: SeededApp, groupId: number): Promise<void> {
  await admin`INSERT INTO connected_app_groups (app_id, group_id) VALUES (${app.id}, ${groupId})`;
  await createMembership(app.botUserId, groupId);
}

export async function installedGroup(app: SeededApp, overrides: Parameters<typeof createGroup>[0] = {}): Promise<SeededGroup> {
  const group = await createGroup({ slug: uniq("dn-afdeling"), ...overrides });
  await install(app, group.id);
  return group;
}

/**
 * A consent row, as the consent page leaves it. The default grants `posts`
 * too — what an app that writes in people's names asks for; pass `scopes`
 * to consent without it.
 */
export async function consent(
  userId: number,
  appId: number,
  revoked = false,
  scopes: string[] = ["openid", "posts", "profile"],
): Promise<void> {
  await admin`
    INSERT INTO connected_app_consents (user_id, app_id, scopes, revoked_at)
    VALUES (${userId}, ${appId}, ${scopes}, ${revoked ? new Date() : null})`;
}

const basic = (id: string, secret: string) =>
  `Basic ${Buffer.from(`${encodeURIComponent(id)}:${encodeURIComponent(secret)}`).toString("base64")}`;

/** A client-credentials token with scope `app`, from the real token endpoint. */
export async function appToken(server: FastifyInstance, app: SeededApp): Promise<string> {
  const res = await server.inject({
    method: "POST",
    url: "/oidc/token",
    headers: {
      authorization: basic(app.clientId, app.clientSecret),
      "content-type": "application/x-www-form-urlencoded",
    },
    payload: new URLSearchParams({ grant_type: "client_credentials", scope: "app" }).toString(),
  });
  expect(res.statusCode, res.body).toBe(200);
  return (res.json() as { access_token: string }).access_token;
}

/** `app.inject` on the App API with the app's bearer token. */
export function appCall(
  server: FastifyInstance,
  token: string,
  method: "GET" | "POST" | "PUT",
  path: string,
  payload?: unknown,
) {
  return server.inject({
    method,
    url: `/api/v1/app${path}`,
    headers: {
      authorization: `Bearer ${token}`,
      ...(payload === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }),
  });
}

export function card(overrides: Record<string, unknown> = {}) {
  return {
    version: "theta.card/v1",
    externalId: uniq("sag"),
    title: "Lokalplan 1234 — Boliger ved Åen",
    subtitle: "DN Testby · Lokalplan",
    badge: { text: "Afventer godkendelse", tone: "warning" },
    fields: [
      { label: "Høringsfrist", value: "20. nov. 2026" },
      { label: "Kommune", value: "Testby" },
    ],
    body: "Høringssvaret afventer godkendelse hos formanden.",
    actions: [{ id: "approve", label: "Godkend og send", style: "primary", confirm: "Godkend og send?" }],
    link: { label: "Åbn i Vores DN", url: "https://app.example.test/sager/1" },
    ...overrides,
  };
}

export interface ReceivedEvent {
  event: CloudEvent<Record<string, unknown>>;
  signatureOk: boolean;
  contentType: string | undefined;
}

export type WebhookReply = { status: number; body?: unknown; delayMs?: number };

/**
 * The app's webhook. Every request's `X-Signature` is checked against the
 * raw body with the app's secret; `reply` decides the answer.
 */
export class FakeAppWebhook {
  readonly received: ReceivedEvent[] = [];
  reply: (event: CloudEvent<Record<string, unknown>>) => WebhookReply = () => ({ status: 200, body: { ok: true } });
  private server: Server | null = null;
  constructor(private readonly secret: () => string) {}

  get url(): string {
    const address = this.server?.address() as AddressInfo | null;
    if (!address) throw new Error("webhook server not started");
    return `http://127.0.0.1:${address.port}/api/hooks/theta`;
  }

  async start(): Promise<void> {
    this.server = createServer((req, res) => void this.handle(req, res));
    await new Promise<void>((resolve) => this.server!.listen(0, "127.0.0.1", resolve));
  }

  async stop(): Promise<void> {
    const server = this.server;
    if (!server) return;
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const raw = Buffer.concat(chunks).toString("utf8");
    const header = req.headers["x-signature"];
    const verdict = verifySignature(this.secret(), raw, typeof header === "string" ? header : undefined);
    const event = JSON.parse(raw) as CloudEvent<Record<string, unknown>>;
    this.received.push({ event, signatureOk: verdict.ok, contentType: req.headers["content-type"] });
    const answer = verdict.ok ? this.reply(event) : { status: 401, body: { message: "Ugyldig signatur" } };
    if (answer.delayMs) await new Promise((r) => setTimeout(r, answer.delayMs));
    if (res.destroyed) return;
    res.writeHead(answer.status, { "content-type": "application/json" });
    res.end(answer.body === undefined ? "" : JSON.stringify(answer.body));
  }
}
