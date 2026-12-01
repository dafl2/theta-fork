import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildServer } from "../src/server.ts";
import { PASSWORD, as, createSignedInUser, signIn } from "./auth-helpers.ts";
import { closeFactories } from "./factories.ts";

/** Udseende on the account (`users.theme`, `text_size`, `bold_text`, `high_contrast`), next to `locale`. */

let app: FastifyInstance;

beforeAll(async () => {
  app = await buildServer();
  await app.ready();
});

afterAll(async () => {
  await app.close();
  await closeFactories();
});

describe("PATCH /me theme", () => {
  it("round-trips, null clears, and anything else is refused", async () => {
    const user = await createSignedInUser();
    const session = await signIn(app, user.email, PASSWORD);

    const initial = await as(app, session, { method: "GET", url: "/api/v1/me" });
    expect(initial.json().data.theme).toBeNull();

    const set = await as(app, session, { method: "PATCH", url: "/api/v1/me", payload: { theme: "dark" } });
    expect(set.statusCode).toBe(200);
    expect(set.json().data.theme).toBe("dark");
    const read = await as(app, session, { method: "GET", url: "/api/v1/me" });
    expect(read.json().data.theme).toBe("dark");

    const untouched = await as(app, session, { method: "PATCH", url: "/api/v1/me", payload: { bioText: "hej" } });
    expect(untouched.json().data.theme).toBe("dark");

    const system = await as(app, session, { method: "PATCH", url: "/api/v1/me", payload: { theme: "system" } });
    expect(system.json().data.theme).toBe("system");

    const cleared = await as(app, session, { method: "PATCH", url: "/api/v1/me", payload: { theme: null } });
    expect(cleared.json().data.theme).toBeNull();

    const bad = await as(app, session, { method: "PATCH", url: "/api/v1/me", payload: { theme: "blue" } });
    expect(bad.statusCode).toBe(422);
  });
});

/** The rest of Udseende (OSO-1243/1244/1245), kept the same way. */
describe("PATCH /me text size, bold text and high contrast", () => {
  it("round-trips each field alone, leaves the others, and null clears", async () => {
    const user = await createSignedInUser();
    const session = await signIn(app, user.email, PASSWORD);
    const me = async () => (await as(app, session, { method: "GET", url: "/api/v1/me" })).json().data;

    expect(await me()).toMatchObject({ textSize: null, boldText: null, highContrast: null });

    const size = await as(app, session, { method: "PATCH", url: "/api/v1/me", payload: { textSize: "larger" } });
    expect(size.statusCode).toBe(200);
    expect(size.json().data).toMatchObject({ textSize: "larger", boldText: null, highContrast: null });

    await as(app, session, { method: "PATCH", url: "/api/v1/me", payload: { boldText: true, theme: "dark" } });
    await as(app, session, { method: "PATCH", url: "/api/v1/me", payload: { highContrast: false } });
    expect(await me()).toMatchObject({ theme: "dark", textSize: "larger", boldText: true, highContrast: false });

    const cleared = await as(app, session, {
      method: "PATCH",
      url: "/api/v1/me",
      payload: { textSize: null, boldText: null, highContrast: null },
    });
    expect(cleared.json().data).toMatchObject({ theme: "dark", textSize: null, boldText: null, highContrast: null });
  });

  it("refuses an unknown size and a switch that is not a boolean", async () => {
    const user = await createSignedInUser();
    const session = await signIn(app, user.email, PASSWORD);
    for (const payload of [{ textSize: "huge" }, { boldText: "yes" }, { highContrast: 1 }]) {
      const res = await as(app, session, { method: "PATCH", url: "/api/v1/me", payload });
      expect(res.statusCode, JSON.stringify(payload)).toBe(422);
    }
  });
});
