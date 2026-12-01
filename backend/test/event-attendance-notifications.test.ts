import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { withData } from "../src/data/context.ts";
import { notificationsRepo } from "../src/data/index.ts";
import { withLocale } from "../src/lib/i18n.ts";
import { buildNotificationEmail } from "../src/modules/notifications/email.ts";
import { buildPushPayload } from "../src/modules/notifications/payload.ts";
import {
  notifyEventAttendanceDecided,
  notifyEventAttendanceRequested,
} from "../src/modules/notifications/producers.ts";
import { RecordingQueue, setJobQueue } from "../src/modules/notifications/queue.ts";
import { notificationExcerpt, renderNotification } from "../src/modules/notifications/render.ts";
import { runPurgeExpiredDataJob } from "../src/modules/notifications/jobs.ts";
import { NOTIFICATION_TYPES, wireNameFor } from "../src/modules/notifications/types.ts";
import {
  admin,
  closeFactories,
  createGroup,
  createMembership,
  createUser,
  type SeededGroup,
  type SeededUser,
} from "./factories.ts";
import { seedEvent } from "./events-fixtures.ts";

/**
 * INVITE-ONLY EVENTS — the three notifications (1029-1031) and the nightly
 * purge of the invite list (theta-internal/plans/superpowers/specs/2026-10-30-invite-only-events.md).
 *
 * The producers are driven directly, inside a viewer's transaction, as the
 * routes call them: a request goes to the organisers, an answer goes to the
 * requester and is the ORGANISERS' — no editor is ever named in it.
 */

let group: SeededGroup;
let creator: SeededUser;
let editor: SeededUser;
let leftEditor: SeededUser;
let groupAdmin: SeededUser;
let requester: SeededUser;
let other: SeededUser;

const EDITOR_NAME = "Eskild Redaktørsen";

interface Row {
  user_id: number;
  actor_id: number | null;
  notification_type: number;
  data: Record<string, unknown>;
}

async function rows(eventId: number, type: number): Promise<Row[]> {
  const found = await admin<Row[]>`
    SELECT user_id, actor_id, notification_type, data FROM notifications
    WHERE notification_type = ${type} AND (data->>'event_id')::bigint = ${eventId}
    ORDER BY user_id`;
  return found.map((r) => ({
    ...r,
    user_id: Number(r.user_id),
    actor_id: r.actor_id == null ? null : Number(r.actor_id),
  }));
}

async function editedEvent(): Promise<number> {
  const event = await seedEvent({ authorId: creator.id, groupIds: [group.id], title: "Sommerfest <b>2026</b>" });
  await admin`INSERT INTO event_editors (event_id, user_id) VALUES (${event.id}, ${editor.id}), (${event.id}, ${leftEditor.id})`;
  return event.id;
}

beforeAll(async () => {
  setJobQueue(new RecordingQueue());
  group = await createGroup({ privacyLevel: "private_group", name: "Fællesspisning" });
  creator = await createUser({ name: "Clara Creator" });
  editor = await createUser({ name: EDITOR_NAME });
  leftEditor = await createUser({ name: "Lene Gået" });
  groupAdmin = await createUser({ name: "Gert Admin" });
  requester = await createUser({ name: "Rasmus Anmoder" });
  other = await createUser({ name: "Olga Anden" });
  await createMembership(creator.id, group.id);
  await createMembership(editor.id, group.id);
  // A co-editor's grant holds only while they are an active member.
  await createMembership(leftEditor.id, group.id, { status: "expelled" });
  await createMembership(groupAdmin.id, group.id, { role: "admin" });
  await createMembership(requester.id, group.id);
  await createMembership(other.id, group.id);
});

afterAll(async () => {
  await notificationsRepo.closeSystemData();
  await closeFactories();
});

describe("eventAttendanceRequested (1029)", () => {
  it("tells the creator and the co-editors in force, not the requester or a group admin", async () => {
    const eventId = await editedEvent();
    await withData({ id: requester.id, isStaff: false }, (ctx) =>
      notifyEventAttendanceRequested(ctx, { eventId, actorId: requester.id }),
    );

    const found = await rows(eventId, NOTIFICATION_TYPES.eventAttendanceRequested);
    expect(found.map((r) => r.user_id)).toEqual([creator.id, editor.id].sort((a, b) => a - b));
    for (const r of found) {
      expect(r.actor_id).toBe(requester.id);
      expect(r.data).toMatchObject({ event_id: eventId, event_title: "Sommerfest <b>2026</b>", display_name: "Rasmus Anmoder" });
    }
    expect(wireNameFor(NOTIFICATION_TYPES.eventAttendanceRequested)).toBe("event_attendance_requested");
    // The editor lands on the Anmodninger tab, where the decision is made.
    const rendered = renderNotification({
      notificationId: 1,
      notificationType: found[0]!.notification_type,
      rootPostId: null,
      postId: null,
      data: found[0]!.data,
      group: null,
      actorName: "Rasmus Anmoder",
      otherActorCount: 0,
      otherActorNames: [],
    });
    expect(rendered.href).toBe(`/begivenheder/${eventId}?fane=anmodninger`);
  });

  it("does not tell an organiser who muted the event", async () => {
    const eventId = await editedEvent();
    await admin`INSERT INTO event_mutes (event_id, user_id) VALUES (${eventId}, ${editor.id})`;
    await withData({ id: requester.id, isStaff: false }, (ctx) =>
      notifyEventAttendanceRequested(ctx, { eventId, actorId: requester.id }),
    );
    expect((await rows(eventId, NOTIFICATION_TYPES.eventAttendanceRequested)).map((r) => r.user_id)).toEqual([creator.id]);
  });

  it("does not tell an editor about their own request", async () => {
    const eventId = await editedEvent();
    await withData({ id: editor.id, isStaff: false }, (ctx) =>
      notifyEventAttendanceRequested(ctx, { eventId, actorId: editor.id }),
    );
    expect((await rows(eventId, NOTIFICATION_TYPES.eventAttendanceRequested)).map((r) => r.user_id)).toEqual([creator.id]);
  });
});

describe("eventAttendanceApproved / eventAttendanceDeclined (1030 / 1031)", () => {
  it("tells each approved person, from nobody, and not the editor who decided", async () => {
    const eventId = await editedEvent();
    await withData({ id: editor.id, isStaff: false }, (ctx) =>
      notifyEventAttendanceDecided(ctx, {
        eventId,
        actorId: editor.id,
        userIds: [requester.id, other.id, editor.id],
        decision: "approve",
        message: "ignored on an approval",
      }),
    );
    const found = await rows(eventId, NOTIFICATION_TYPES.eventAttendanceApproved);
    expect(found.map((r) => r.user_id)).toEqual([requester.id, other.id].sort((a, b) => a - b));
    for (const r of found) {
      expect(r.actor_id).toBeNull();
      expect(r.data).not.toHaveProperty("display_name");
      expect(r.data).not.toHaveProperty("message");
    }
    const text = renderNotification({
      notificationId: 1, notificationType: found[0]!.notification_type, rootPostId: null, postId: null,
      data: found[0]!.data, group: null, actorName: null, otherActorCount: 0, otherActorNames: [],
    }).text;
    expect(text).toBe("Din anmodning om at deltage i «Sommerfest <b>2026</b>» blev godkendt");
    expect(await rows(eventId, NOTIFICATION_TYPES.eventAttendanceDeclined)).toEqual([]);
  });

  it("carries the organisers' message on a decline and never names the editor", async () => {
    const eventId = await editedEvent();
    // The requester muted the event; a decision about them still arrives.
    await admin`INSERT INTO event_mutes (event_id, user_id) VALUES (${eventId}, ${requester.id})`;
    const message = "Desværre er der kun plads til <script>x</script> naboer";
    await withData({ id: editor.id, isStaff: false }, (ctx) =>
      notifyEventAttendanceDecided(ctx, {
        eventId,
        actorId: editor.id,
        userIds: [requester.id],
        decision: "decline",
        message: `  ${message}  `,
      }),
    );
    const [row, ...rest] = await rows(eventId, NOTIFICATION_TYPES.eventAttendanceDeclined);
    expect(rest).toEqual([]);
    expect(row!.user_id).toBe(requester.id);
    expect(row!.actor_id).toBeNull();
    expect(row!.data).toEqual({ event_id: eventId, event_title: "Sommerfest <b>2026</b>", group: "Fællesspisning", message });
    expect(JSON.stringify(row!.data)).not.toContain(EDITOR_NAME);

    const input = {
      notificationId: 1,
      notificationType: row!.notification_type,
      rootPostId: null,
      postId: null,
      data: row!.data,
      group: null,
      actorName: null,
      otherActorCount: 0,
      otherActorNames: [],
    };
    const rendered = renderNotification(input);
    expect(rendered.key).toBe("event_attendance_declined");
    expect(rendered.href).toBe(`/begivenheder/${eventId}`);
    expect(rendered.params).toEqual({ eventTitle: "Sommerfest <b>2026</b>", message });
    expect(rendered.text).toBe("Din anmodning om at deltage i «Sommerfest <b>2026</b>» blev afvist");
    expect(withLocale("en", () => renderNotification(input).text)).toBe(
      "Your request to attend “Sommerfest <b>2026</b>” was declined",
    );
    // The note is the excerpt, labelled as the organisers', not glued onto the sentence.
    expect(notificationExcerpt(row!.notification_type, row!.data)).toBe(
      `Besked fra arrangørerne: ${message}`,
    );

    // The mail is plain text in an escaped template: nothing of the message is markup.
    const payload = buildPushPayload({ id: 1, notificationType: row!.notification_type, rootPostId: null, postId: null, groupId: null, data: row!.data });
    const mail = buildNotificationEmail([payload], "rasmus@example.test", requester.id)!;
    expect(mail.html).not.toContain("<script>");
    expect(mail.html).not.toContain("<b>2026");
    expect(mail.html).toContain("&lt;script&gt;");
    expect(mail.html).not.toContain(EDITOR_NAME);
    expect(mail.text).toContain(`Besked fra arrangørerne: ${message}`);
    expect(mail.subject).toBe("Din anmodning om at deltage i «Sommerfest <b>2026</b>» blev afvist");
  });

  it("a decline without a message says only that it was declined", async () => {
    const eventId = await editedEvent();
    await withData({ id: creator.id, isStaff: false }, (ctx) =>
      notifyEventAttendanceDecided(ctx, { eventId, actorId: creator.id, userIds: [other.id], decision: "decline", message: "   " }),
    );
    const [row] = await rows(eventId, NOTIFICATION_TYPES.eventAttendanceDeclined);
    expect(row!.data["message"]).toBeNull();
    const text = renderNotification({
      notificationId: 1, notificationType: row!.notification_type, rootPostId: null, postId: null,
      data: row!.data, group: null, actorName: null, otherActorCount: 0, otherActorNames: [],
    }).text;
    expect(text).toBe("Din anmodning om at deltage i «Sommerfest <b>2026</b>» blev afvist");
    expect(notificationExcerpt(row!.notification_type, row!.data)).toBeNull();
  });
});

describe("the invite list's purge", () => {
  beforeEach(async () => {
    await admin`DELETE FROM event_invitees`;
  });

  async function eventAt(input: { startsAgo: string; endsAgo?: string; deleted?: boolean }): Promise<number> {
    const rows = await admin<{ id: number }[]>`
      INSERT INTO events (author_id, title, starts_at, ends_at, deleted_at)
      VALUES (${creator.id}, 'Liste', now() - ${input.startsAgo}::interval,
              ${input.endsAgo == null ? null : admin`now() - ${input.endsAgo}::interval`},
              ${input.deleted ? admin`now()` : null})
      RETURNING id`;
    const id = Number(rows[0]!.id);
    await admin`INSERT INTO event_invitees (event_id, email) VALUES (${id}, 'a@example.test'), (${id}, 'b@example.test')`;
    return id;
  }

  async function left(): Promise<number[]> {
    const found = await admin<{ event_id: number }[]>`SELECT DISTINCT event_id FROM event_invitees`;
    return found.map((r) => Number(r.event_id)).sort((a, b) => a - b);
  }

  it("deletes the lists of events that ended over 30 days ago or were deleted, and nothing else", async () => {
    const endedLongAgo = await eventAt({ startsAgo: "40 days", endsAgo: "31 days" });
    const startedLongAgoNoEnd = await eventAt({ startsAgo: "31 days" });
    const deleted = await eventAt({ startsAgo: "-10 days", deleted: true });
    // Started 40 days ago but ENDED 29 days ago: the end is what counts.
    const longRunning = await eventAt({ startsAgo: "40 days", endsAgo: "29 days" });
    const recent = await eventAt({ startsAgo: "29 days" });
    const upcoming = await eventAt({ startsAgo: "-7 days" });

    const result = await runPurgeExpiredDataJob(new Date(), 1);

    expect(result.eventInvitees).toBe(6);
    expect(await left()).toEqual([longRunning, recent, upcoming].sort((a, b) => a - b));
    expect(await left()).not.toContain(endedLongAgo);
    expect(await left()).not.toContain(startedLongAgoNoEnd);
    expect(await left()).not.toContain(deleted);

    expect((await runPurgeExpiredDataJob()).eventInvitees).toBe(0);
  });
});
