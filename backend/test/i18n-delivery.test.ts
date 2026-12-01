import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { notificationsRepo } from "../src/data/index.ts";
import {
  resetEmailTransport,
  setEmailTransport,
  type OutgoingEmail,
} from "../src/modules/mail/index.ts";
import { resetNotificationsConfig } from "../src/modules/notifications/config.ts";
import { runEmailJob, runPushJob } from "../src/modules/notifications/jobs.ts";
import { NOTIFICATION_TYPES } from "../src/modules/notifications/types.ts";
import {
  admin,
  closeFactories,
  createGroup,
  createUser,
  type SeededGroup,
  type SeededUser,
} from "./factories.ts";

/**
 * EMAIL AND PUSH ARE WRITTEN IN THE RECIPIENT'S LANGUAGE — `users.locale`,
 * Danish when it is null — not in whatever scope the job happens to run in.
 */

const mailbox: OutgoingEmail[] = [];
const previousEnv = { ...process.env };
const realFetch = globalThis.fetch;
let expoBodies: unknown[] = [];

let english: SeededUser;
let danish: SeededUser;
let actor: SeededUser;
let group: SeededGroup;

beforeAll(async () => {
  process.env.THETA_EMAILS_ENABLED = "1";
  resetNotificationsConfig();
  globalThis.fetch = (async (input: unknown, init?: { body?: unknown }) => {
    if (String(input).includes("exp.host")) expoBodies.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({ data: [{ status: "ok", id: "t" }] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  setEmailTransport({
    async send(email: OutgoingEmail) {
      mailbox.push(email);
    },
  });

  english = await createUser({ name: "Emma" });
  danish = await createUser({ name: "Dorte" });
  actor = await createUser({ name: "Bo" });
  group = await createGroup({ privacyLevel: "private_group", name: "Nabohaven" });
  await admin`UPDATE users SET locale = 'en' WHERE id = ${english.id}`;
});

afterAll(async () => {
  globalThis.fetch = realFetch;
  process.env = previousEnv;
  resetEmailTransport();
  resetNotificationsConfig();
  await notificationsRepo.closeSystemData();
  await closeFactories();
});

beforeEach(() => {
  mailbox.length = 0;
  expoBodies = [];
});

async function replyNotification(userId: number, queueEmail = false): Promise<number> {
  const rows = await admin<{ id: number }[]>`
    INSERT INTO notifications (user_id, notification_type, actor_id, group_id, data)
    VALUES (${userId}, ${NOTIFICATION_TYPES.reply}, ${actor.id}, ${group.id},
            ${JSON.stringify({ display_name: "Bo", excerpt: "Ja tak!" })}::jsonb)
    RETURNING id`;
  const id = Number(rows[0]!.id);
  // Queued two hours ago: the email job only mails what has waited an hour.
  if (queueEmail) {
    await admin`
      INSERT INTO pending_notification_emails (user_id, notification_id, created_at)
      VALUES (${userId}, ${id}, now() - interval '2 hours')`;
  }
  return id;
}

describe("(f) push", () => {
  it("is English for a recipient whose locale is en, Danish otherwise", async () => {
    for (const user of [english, danish]) {
      await admin`
        INSERT INTO expo_push_subscriptions (user_id, expo_token)
        VALUES (${user.id}, ${`ExponentPushToken[${user.id}]`})`;
    }

    await runPushJob({ notificationId: await replyNotification(english.id), userId: english.id });
    await runPushJob({ notificationId: await replyNotification(danish.id), userId: danish.id });

    const titles = expoBodies.map((body) => (body as { title: string }[])[0]!.title);
    expect(titles).toEqual(["Bo commented on your post", "Bo kommenterede dit opslag"]);
  });
});

describe("(f) email", () => {
  it("the bundled mail is English for an en recipient", async () => {
    await replyNotification(english.id, true);
    await replyNotification(english.id, true);

    await runEmailJob({ userId: english.id });

    expect(mailbox).toHaveLength(1);
    const mail = mailbox[0]!;
    expect(mail.subject).toBe("You have 2 new notifications");
    expect(mail.text).toContain("Bo commented on your post");
    expect(mail.text).toContain("Change your email settings:");
    expect(mail.html).toContain('<html lang="en">');
    expect(mail.html).toContain("This email was sent from Theta");
    expect(mail.html).not.toMatch(/notifikationer<|Skift dine/);
  });

  it("and unchanged Danish for a recipient who never chose", async () => {
    await replyNotification(danish.id, true);

    await runEmailJob({ userId: danish.id });

    expect(mailbox[0]!.subject).toBe("Bo kommenterede dit opslag");
    expect(mailbox[0]!.html).toContain('<html lang="da">');
    expect(mailbox[0]!.html).toContain("Se i Theta");
  });
});
