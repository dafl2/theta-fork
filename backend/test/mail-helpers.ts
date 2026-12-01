import type { ComposedEmail } from "../src/modules/mail/index.ts";
import {
  QUEUES,
  RecordingQueue,
  setJobQueue,
  type JobQueue,
} from "../src/modules/notifications/queue.ts";

/**
 * The outbox, for tests.
 *
 * Routes do not send mail; they compose a message and put it on `theta.mail`
 * (src/modules/mail/outbox.ts). So "did this route email the invitee" is a
 * question about the QUEUE, and this installs a recorder to answer it.
 *
 * That is the same seam production uses, not a parallel one: the old
 * `setAuthEmailSink()` existed only for tests and was the reason auth mail
 * could pass its tests while reaching no transport at all.
 *
 * Delivery — the transport, the kill switch, the sender identity — is a
 * separate question, asked of `deliverEmail()` directly in test/mail.test.ts.
 */
export class MailOutbox {
  readonly queue = new RecordingQueue();

  /** Everything queued so far, oldest first. */
  get all(): ComposedEmail[] {
    return this.queue.for(QUEUES.mail) as unknown as ComposedEmail[];
  }

  to(address: string): ComposedEmail[] {
    return this.all.filter((m) => m.to === address);
  }

  ofKind(kind: ComposedEmail["kind"]): ComposedEmail[] {
    return this.all.filter((m) => m.kind === kind);
  }

  clear(): void {
    this.queue.clear();
  }
}

/**
 * Install a recorder. Call `restoreMailOutbox()` in `afterAll` — the queue is
 * process-global and the suite runs every file in one fork.
 */
export function installMailOutbox(): MailOutbox {
  const outbox = new MailOutbox();
  setJobQueue(outbox.queue);
  return outbox;
}

/** Put the "no queue configured" default back. */
export function restoreMailOutbox(): void {
  setJobQueue(new UnconfiguredForTests());
}

class UnconfiguredForTests implements JobQueue {
  async send(): Promise<void> {
    /* drops, like the real default */
  }

  async sendMany(): Promise<void> {
    /* drops, like the real default */
  }
}
