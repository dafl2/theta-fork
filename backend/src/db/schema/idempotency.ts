import {
  bigint,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
} from "drizzle-orm/pg-core";
import { createdAtOnly } from "./_shared.ts";
import { users } from "./users.ts";

/**
 * ONE CREATING POST, REMEMBERED — spec §1.8 / D13.
 *
 * "I tapped send once and it posted twice" is the most visible correctness bug
 * a community app can have, and it is not hypothetical: a flaky mobile
 * connection retries a request whose response never arrived, and the server
 * has no way to tell that retry from a second post.
 *
 * `Idempotency-Key` is a caller-generated string; `(user_id, key)` is the
 * primary key, so the FIRST request to present a key claims it and every later
 * one with the same key replays the stored answer. The key is claimed INSIDE
 * the request's own transaction, before any work — see src/http/idempotency.ts
 * — so a rolled-back request leaves no claim behind and a committed one leaves
 * a claim that is committed with the row it created.
 *
 * WHAT IS STORED IS THE RESOURCE, NOT THE HTTP RESPONSE. `meta.requestId` is a
 * fact about one response and must not be replayed as if it were this one's;
 * the replay is re-enveloped with its own request id and `meta.idempotentReplay:
 * true`. `status` and `location` are stored because a 201's `Location` header
 * is part of what the caller lost.
 *
 * `request_hash` is what makes "same key, different body -> 409" possible
 * (D13): it covers the method, the path and the body, so reusing a key for a
 * different act is refused rather than silently answered with the wrong
 * resource.
 *
 * RETENTION IS 24 HOURS, and it is enforced by READING rather than by a
 * sweeper: a claim older than 24 h is taken over in place. A sweeper is still
 * worth having for the disk, but nothing depends on it having run.
 */
export const idempotencyKeys = pgTable(
  "idempotency_keys",
  {
    userId: bigint({ mode: "number" }).notNull(),
    /** Caller-generated. A UUID in practice; any opaque string in the contract. */
    key: text().notNull(),
    /** sha256 of method + path + body. A different act under the same key is 409. */
    requestHash: text().notNull(),
    /** NULL while the claim is held and the work has not finished. */
    status: integer(),
    /** The RESOURCE that was created — `data` in the envelope, not the envelope. */
    body: jsonb(),
    location: text(),
    ...createdAtOnly,
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.key], name: "idempotency_keys_pkey" }),
    // Named, because drizzle/0014 wrote it by hand and Postgres named it. See
    // README, "Migrations are hand-written".
    foreignKey({
      name: "idempotency_keys_user_id_fkey",
      columns: [t.userId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
    index("idempotency_keys_created_at_idx").on(t.createdAt),
  ],
);
