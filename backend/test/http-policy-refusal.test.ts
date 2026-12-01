import { sql } from "drizzle-orm";
import Fastify from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withData } from "../src/data/context.ts";
import { installErrorHandler, isPolicyRefusal } from "../src/http/errors.ts";
import { admin, closeFactories, createUser, type SeededUser } from "./factories.ts";

/**
 * SQLSTATE 42501, as the driver actually delivers it.
 *
 * `isPolicyRefusal` walks the `cause` chain, and that half of the mapping was
 * pinned by NOTHING: both existing regression tests (discovery-groups.test.ts
 * and api-v1-broadcasts.test.ts) construct `Object.assign(new Error(…), {code:
 * "42501"})` — an error with a TOP-LEVEL code, which is exactly the version
 * the author reports getting wrong first, and which "NEVER FIRED on a real
 * refusal". Replacing the walk with `error?.code === "42501"` keeps both of
 * those green while every real policy refusal 500s again.
 *
 * So this file trips a REAL policy — no synthetic error anywhere in it — and
 * asserts the shape as well as the answer:
 *
 *   1. the thrown error's own `code` is undefined (drizzle wraps it),
 *   2. the SQLSTATE lives on `.cause`,
 *   3. the predicate says yes,
 *   4. the funnel answers 403 with the ordinary refusal body, naming neither
 *      the table nor the policy.
 *
 * AND THE POLICY IT TRIPS IS THE ONE `src/routes/admin-feedback.ts` DESCRIBES
 *
 * That file's header said "THE GATE IS EXPLICIT, BECAUSE THE TABLE HAS NO RLS
 * … there is no backstop underneath a forgotten check". drizzle/0019 gave
 * `feedbacks` three policies, so the sentence was the opposite of the schema.
 * The corrected sentence makes a claim of its own — that the explicit gate and
 * the policies AGREE, and that the policies would fail SILENTLY (an empty list,
 * a no-op update) rather than loudly if the gate were ever dropped — and the
 * second describe below is that claim, checked against the database rather
 * than read off the migration.
 */

let alice: SeededUser;
let bob: SeededUser;
let siteAdmin: SeededUser;

beforeAll(async () => {
  alice = await createUser({});
  bob = await createUser({});
  siteAdmin = await createUser({ admin: true });
});

afterAll(async () => {
  await closeFactories();
});

/**
 * `feedbacks_insert` is `WITH CHECK (user_id = app_current_user_id())`. Alice
 * claiming Bob's id is the cheapest real WITH CHECK violation in the schema,
 * and it needs no group, no membership and no fixture beyond two accounts.
 */
async function realRefusal(): Promise<unknown> {
  try {
    await withData({ id: alice.id, isStaff: false }, (ctx) =>
      ctx.tx.execute(
        sql`INSERT INTO feedbacks (user_id, message) VALUES (${bob.id}, 'ikke min')`,
      ),
    );
  } catch (error) {
    return error;
  }
  throw new Error("the INSERT was NOT refused — feedbacks_insert is gone?");
}

describe("a policy refusal as the driver delivers it", () => {
  it("carries the SQLSTATE on `cause`, not on the error that was thrown", async () => {
    const error = await realRefusal();

    // THE WHOLE REASON THE WALK EXISTS. If this ever becomes "42501", the
    // driver stopped wrapping and the top-level check would have been enough
    // — but it is undefined today, on the real path, through drizzle.
    expect((error as { code?: unknown }).code).toBeUndefined();

    const cause = (error as { cause?: { code?: unknown } }).cause;
    expect(cause?.code).toBe("42501");
    expect(isPolicyRefusal(error)).toBe(true);
  });

  it("is not confused by an error that merely has a cause", async () => {
    expect(isPolicyRefusal(new Error("plain"))).toBe(false);
    expect(isPolicyRefusal({ cause: { cause: { code: "23505" } } })).toBe(false);
    expect(isPolicyRefusal(null)).toBe(false);
    // A chain deeper than the walk's five links is not followed. Stated so the
    // bound is a decision rather than an accident.
    let deep: unknown = { code: "42501" };
    for (let i = 0; i < 6; i += 1) deep = { cause: deep };
    expect(isPolicyRefusal(deep)).toBe(false);
  });

  it("reaches the /theta funnel as a 403 that names no table and no policy", async () => {
    const app = Fastify();
    installErrorHandler(app);
    app.get("/__real-refusal", async () => {
      await withData({ id: alice.id, isStaff: false }, (ctx) =>
        ctx.tx.execute(
          sql`INSERT INTO feedbacks (user_id, message) VALUES (${bob.id}, 'ikke min')`,
        ),
      );
      return { ok: true };
    });

    const res = await app.inject({ method: "GET", url: "/__real-refusal" });
    expect(res.statusCode).toBe(403);
    const body = res.json<{ error: string; error_code: string }>();
    expect(body.error_code).toBe("forbidden");
    expect(body.error).not.toContain("feedbacks");
    expect(body.error).not.toContain("row-level");
    await app.close();
  });
});

/**
 * WHAT IS UNDERNEATH THE SIX `requirePlatformAdmin()` CALLS in
 * src/routes/admin-feedback.ts. The route gate itself is pinned in
 * test/admin-feedback.test.ts (every route, anonymous and signed-in non-admin,
 * 403). This is the other half: what the database would do if one of them were
 * ever dropped.
 */
describe("the feedbacks policies and the explicit gate", () => {
  it("agree — and the policy's refusal is SILENT, which is why the gate stays", async () => {
    const [row] = await admin<{ id: number }[]>`
      INSERT INTO feedbacks (user_id, message, status)
      VALUES (${bob.id}, 'Bobs feedback', 'open') RETURNING id`;
    const id = row!.id;

    // READ: the admin arm returns everything; a plain user sees only their
    // own row — a 200 with a short list, not an error. That is the failure
    // mode a dropped gate would produce.
    const asAdmin = await withData({ id: siteAdmin.id, isStaff: true }, (ctx) =>
      ctx.tx.execute(sql`SELECT id FROM feedbacks WHERE id = ${id}`),
    );
    expect(asAdmin.length).toBe(1);

    const asStranger = await withData({ id: alice.id, isStaff: false }, (ctx) =>
      ctx.tx.execute(sql`SELECT id FROM feedbacks WHERE id = ${id}`),
    );
    expect(asStranger.length).toBe(0);

    const asAuthor = await withData({ id: bob.id, isStaff: false }, (ctx) =>
      ctx.tx.execute(sql`SELECT id FROM feedbacks WHERE id = ${id}`),
    );
    expect(asAuthor.length).toBe(1);

    // TRIAGE: `feedbacks_update` is platform-admin only, matching the gate.
    await withData({ id: siteAdmin.id, isStaff: true }, (ctx) =>
      ctx.tx.execute(sql`UPDATE feedbacks SET status = 'solved' WHERE id = ${id}`),
    );
    expect(
      (await admin<{ status: string }[]>`SELECT status FROM feedbacks WHERE id = ${id}`)[0]!
        .status,
    ).toBe("solved");

    // The author is not an admin, and the UPDATE's USING arm hides the row
    // rather than raising: zero rows changed, no error, HTTP 200 if a handler
    // ever ran it without the gate.
    await withData({ id: bob.id, isStaff: false }, (ctx) =>
      ctx.tx.execute(sql`UPDATE feedbacks SET status = 'ignored' WHERE id = ${id}`),
    );
    expect(
      (await admin<{ status: string }[]>`SELECT status FROM feedbacks WHERE id = ${id}`)[0]!
        .status,
    ).toBe("solved");
  });
});
