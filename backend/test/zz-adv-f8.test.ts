import postgres from "postgres";
import { afterAll, describe, expect, it } from "vitest";
import {
  admin,
  closeFactories,
  createGroup,
  createMembership,
  createUser,
} from "./factories.ts";

/**
 * Diagnostic for prior finding F-8: what a transaction with no viewer pinned
 * is permitted to do to the `memberships` table under the app role.
 */
const appDb = postgres(process.env.DATABASE_URL!, {
  max: 2,
  prepare: false,
  onnotice: () => {},
});

afterAll(async () => {
  await appDb.end();
  await closeFactories();
});

describe("F-8 diagnostic", () => {
  it("records what a viewer-less transaction may write", async () => {
    const target = await createUser();
    const group = await createGroup({ privacyLevel: "secret_group" });
    const log: string[] = [];

    for (const setter of ["''", "NULL"]) {
      try {
        await appDb.begin(async (tx) => {
          await tx.unsafe(`SELECT set_config('app.user_id', ${setter}, true)`);
          const who = await tx`SELECT current_user AS u, app_current_user_id() AS aid`;
          log.push(`setter=${setter} role=${who[0]!.u} viewer=${who[0]!.aid}`);
          const r = await tx`
            INSERT INTO memberships (user_id, group_id, status, role)
            VALUES (${target.id}, ${group.id}, 'active', 'admin')
            RETURNING id`;
          log.push(`setter=${setter} write accepted, id=${r[0]!.id}`);
        });
      } catch (e) {
        log.push(`setter=${setter} write refused: ${(e as Error).message}`);
      }
      await admin`DELETE FROM memberships WHERE user_id = ${target.id}`;
    }

    try {
      await appDb.begin(async (tx) => {
        const who = await tx`SELECT app_current_user_id() AS aid`;
        log.push(`unset viewer=${who[0]!.aid}`);
        const r = await tx`
          INSERT INTO memberships (user_id, group_id, status, role)
          VALUES (${target.id}, ${group.id}, 'active', 'admin')
          RETURNING id`;
        log.push(`unset write accepted, id=${r[0]!.id}`);
      });
    } catch (e) {
      log.push(`unset write refused: ${(e as Error).message}`);
    }
    await admin`DELETE FROM memberships WHERE user_id = ${target.id}`;

    await createMembership(target.id, group.id, { role: "member" });
    try {
      await appDb.begin(async (tx) => {
        await tx`SELECT set_config('app.user_id', '', true)`;
        const r = await tx`
          UPDATE memberships SET role = 'admin'
           WHERE user_id = ${target.id} AND group_id = ${group.id}
          RETURNING id`;
        log.push(`update touched ${r.length} row(s)`);
      });
    } catch (e) {
      log.push(`update refused: ${(e as Error).message}`);
    }
    const after = await admin<{ role: string }[]>`
      SELECT role FROM memberships WHERE user_id = ${target.id}`;
    log.push(`stored role afterwards = ${after[0]?.role}`);

    console.log("F8DIAG\n" + log.join("\n"));
    expect(log.length).toBeGreaterThan(0);
  });
});
