/**
 * The notifications domain.
 *
 * Other domains need exactly one thing from here: `notify()` — call it inside
 * your own `request.data()` transaction and the notification is stored, the
 * push is enqueued and the email is bundled. Everything else in this barrel is
 * for the process entry point (the worker) or for tests.
 *
 *     import { notify, NOTIFICATION_TYPES } from "../modules/notifications/index.ts";
 *
 *     await request.data(async (ctx) => {
 *       const post = await postsRepo.create(ctx, …);
 *       await notify(ctx, {
 *         userId: parentAuthorId,
 *         actorId: user.id,
 *         notificationType: NOTIFICATION_TYPES.reply,
 *         groupId: post.groupId,
 *         rootPostId: post.rootId,
 *         postId: post.id,
 *         data: { display_name: …, group_slug: …, excerpt: … },
 *       });
 *     });
 */
export { notify, notifyMany, type NotifyInput } from "./service.ts";
/**
 * The PRODUCERS. A write handler calls one of these instead of `notify()`
 * directly — they resolve the recipients, honour anonymity and keep the actor
 * off their own notification. See `producers.ts`.
 */
export {
  actorFacts,
  notifyCommentCreated,
  notifyContentFlagged,
  notifyDirectMessage,
  notifyDmReport,
  notifyEventCancelled,
  notifyEventCreated,
  notifyEventRsvp,
  notifyEventUpdated,
  notifyInviteAccepted,
  notifyMembershipApproved,
  notifyMembershipRequested,
  notifyMembershipSuspended,
  notifyMembershipSuspensionEnded,
  notifyModerationVerdict,
  notifyParticipantsAdded,
  notifyPostCreated,
  notifyPostRejected,
  notifyReaction,
  ANONYMOUS_DISPLAY_NAME,
  type Actor,
} from "./producers.ts";
export {
  BELL_TYPE_IDS,
  EVENT_TYPE_IDS,
  LEGACY_NAMES,
  NOTIFICATION_TYPES,
  notificationTypeName,
  preferenceGroupFor,
  type NotificationTypeName,
  type PreferenceGroup,
} from "./types.ts";
export {
  buildPushPayload,
  notificationTitle,
  notificationUrl,
  type NotificationData,
  type PushPayload,
} from "./payload.ts";
export {
  DEFAULT_PREFERENCES,
  inQuietHours,
  localHour,
  shouldPushNow,
  shouldSendEmail,
  shouldSendPush,
} from "./policy.ts";
// Composition only. The transport, the kill switch and the sender identity are
// `src/modules/mail/` — importing them from here is what let a second, dead
// mail path exist alongside this one.
export {
  buildDigestEmail,
  buildNotificationEmail,
  type DigestCluster,
  type DigestContext,
  type DigestItem,
  type DigestSection,
} from "./email.ts";
export {
  enqueue,
  jobQueue,
  QUEUES,
  RecordingQueue,
  setJobQueue,
  type JobQueue,
  type QueueName,
} from "./queue.ts";
export {
  HANDLERS,
  SCHEDULES,
  runBroadcastFanoutJob,
  runDigestForUser,
  runDigestJob,
  runEmailJob,
  runEventReminderJob,
  runExpireTempBansJob,
  runMemberSnapshotJob,
  runPushJob,
} from "./jobs.ts";
export { startNotificationJobs, stopNotificationJobs } from "./worker.ts";
export { notificationsConfig, resetNotificationsConfig } from "./config.ts";
