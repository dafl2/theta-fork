import { describe, expect, it } from "vitest";
import { drizzle } from "drizzle-orm/postgres-js";
import { sql } from "drizzle-orm";
import postgres from "postgres";
import { eventRsvps, events } from "../src/db/schema/index.ts";

/**
 * The drizzle column-rendering trap, pinned — OSO-460.
 *
 * A `PgColumn` interpolated into a `sql` template does not always render the
 * same way, and the difference is silent: `r.event_id = "id"` is a valid
 * correlated query about the wrong column. It has shipped twice —
 * `dueEventRemindersForJob` reminded nobody in production (OSO-391, PR #152)
 * and `findLiveGroupInviteLink` counted zero for every invite link
 * (src/data/auth.ts) — and both were found by accident rather than by a test.
 *
 * So the four renderings are asserted here, against the installed drizzle.
 * This file is the executable half of the rule in CONVENTIONS.md §3 ("Never
 * interpolate a column into a `sql` template"); the rule is what to do, this
 * is why.
 *
 * IT OPENS NO CONNECTION. `toSQL()` is pure — the client below is constructed
 * against an address nothing listens on and never dialled — so this runs in
 * milliseconds and cannot be flaked by whatever else is using the database.
 *
 * WHY NOT A REGRESSION TEST WITH FIXTURES INSTEAD. Because the fixture is what
 * hid the bug: one event and one RSVP make `r.event_id = r.id` true as `1 = 1`.
 * A test that adds one more single-row scenario reproduces exactly that
 * blindness. This asserts the mechanism, which no amount of data can obscure.
 *
 * IF THIS FILE STARTS FAILING, drizzle changed how it renders columns. That is
 * good news and not a break: read what changed, then decide whether the
 * spelled-out `sql`"events"."id"`` form is still needed. Do not "fix" the
 * expectations to match — they are the whole content of the test.
 */

/** Never connected to. `toSQL()` builds a string and asks the driver nothing. */
const db = drizzle(postgres("postgres://unused@127.0.0.1:1/unused", { max: 1 }), {
  casing: "snake_case",
});

/** The literal form every repository is required to use. */
const EVENTS_ID = sql`"events"."id"`;

describe("a column interpolated into a `sql` template", () => {
  it("renders BARE at the top level of a join-free SELECT list — the trap", () => {
    const { sql: text } = db
      .select({ probe: sql`(SELECT 1 WHERE x = ${events.id})` })
      .from(events)
      .toSQL();

    // Not `"events"."id"`. This is the bug, exactly as it shipped.
    expect(text).toContain(`(SELECT 1 WHERE x = "id")`);
  });

  it("renders QUALIFIED one `sql` level down — which is why no wrapper is safe", () => {
    const { sql: text } = db
      .select({ probe: sql`(SELECT 1 WHERE x = ${sql`${events.id}`})` })
      .from(events)
      .toSQL();

    /**
     * The same column, the same query, one level of nesting: qualified. A
     * helper returning sql`${column.table}.${column}` therefore reads correctly
     * at depth 0 and emits `"events"."events"."id"` at depth 1. There is no
     * wrapper that is right everywhere, and that is why CONVENTIONS.md says to
     * write the string rather than to use one.
     */
    expect(text).toContain(`(SELECT 1 WHERE x = "events"."id")`);
  });

  it("renders QUALIFIED when the query has a join, whatever the depth", () => {
    const { sql: text } = db
      .select({ probe: sql`(SELECT 1 WHERE x = ${events.id})` })
      .from(events)
      .leftJoin(eventRsvps, sql`false`)
      .toSQL();

    // `isSingleTable` is false, so the SELECT list qualifies like everything
    // else. This is why the trap only ever appears on the simplest queries.
    expect(text).toContain(`(SELECT 1 WHERE x = "events"."id")`);
  });

  it("renders the spelled-out form identically wherever it is used", () => {
    const { sql: text } = db
      .select({
        top: sql`(SELECT 1 WHERE x = ${EVENTS_ID})`,
        nested: sql`(SELECT 1 WHERE x = ${sql`${EVENTS_ID}`})`,
      })
      .from(events)
      .toSQL();

    // Two occurrences, both qualified, no doubling. That stability is the
    // entire reason the repositories spell it out.
    expect(text.match(/\(SELECT 1 WHERE x = "events"\."id"\)/g)).toHaveLength(2);
  });

  it("applies snake_case to the column name in every one of those forms", () => {
    // The casing is the dialect's, not the schema's: `startsAt` is declared
    // camelCase and rendered `starts_at`. A helper that read `column.name`
    // would get `startsAt` and produce SQL that does not compile — the other
    // reason the string is written out.
    expect(events.startsAt.name).toBe("startsAt");

    const { sql: text } = db
      .select({ probe: sql`(SELECT 1 WHERE x = ${sql`${events.startsAt}`})` })
      .from(events)
      .toSQL();

    expect(text).toContain(`"events"."starts_at"`);
  });
});
