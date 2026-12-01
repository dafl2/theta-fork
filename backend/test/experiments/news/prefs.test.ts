import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildServer } from "../../../src/server.ts";
import { admin, closeFactories, createUser, type SeededUser } from "../../factories.ts";
import { signIn } from "../../groups-factories.ts";

/**
 * THE SERVER-SIDE OPT-IN AND THE NEWS SETTINGS (OSO-1077).
 *
 *  - Only a granted person can switch an experiment on; switching it on shows
 *    in `Me.enabledExperiments` (and `Me.experiments` is what it always was);
 *    revoking the grant switches it off.
 *  - The first switch-on of `news` fills the settings from `base_location`,
 *    and never again.
 *  - `/news/prefs` keeps what is known and answers with the four categories
 *    (OSO-1119), and the chips the installed apps still read.
 */

let app: FastifyInstance;
let granted: SeededUser;
let stranger: SeededUser;
const cookies: Record<number, string> = {};
const CLIENT = { "x-theta-client": "theta-test/1.0" };

const call = (method: "GET" | "PUT", url: string, user: SeededUser, payload?: object) =>
  app.inject({ method, url, headers: { ...CLIENT, cookie: cookies[user.id]! }, ...(payload ? { payload } : {}) });
const me = async (user: SeededUser) =>
  (await call("GET", "/api/v1/me", user)).json().data as {
    experiments: string[];
    enabledExperiments: string[];
  };
const optIn = (user: SeededUser, enabled: boolean, feature = "news") =>
  call("PUT", `/api/v1/me/experiments/${feature}`, user, { enabled });

beforeAll(async () => {
  app = await buildServer();
  await app.ready();
  granted = await createUser({ name: "Nyhedslæser" });
  stranger = await createUser({ name: "Uden adgang" });
  for (const u of [granted, stranger]) cookies[u.id] = await signIn(u.id);
  await admin`INSERT INTO user_features (user_id, feature, enabled) VALUES (${granted.id}, 'news', true)`;
  // 6700 Esbjerg: the prefill must name the kommune, not the nearest centre (Fanø).
  await admin`INSERT INTO user_profiles (user_id, base_location) VALUES (${granted.id}, 'postnummer:6700')`;
});

afterAll(async () => {
  await app.close();
  await closeFactories();
});

describe("PUT /api/v1/me/experiments/{feature}", () => {
  it("refuses to switch on what was not granted", async () => {
    expect((await optIn(stranger, true)).statusCode).toBe(403);
    expect((await optIn(granted, true, "channels")).statusCode).toBe(403);
    expect((await optIn(granted, true, "teleportation")).statusCode).toBe(403);
    // Off is always fine: there is nothing to refuse.
    expect((await optIn(stranger, false)).statusCode).toBe(204);
    expect(await me(stranger)).toMatchObject({ experiments: [], enabledExperiments: [] });
  });

  it("switches it on, prefilling the kommune from the profile once", async () => {
    expect(await me(granted)).toMatchObject({ experiments: ["news"], enabledExperiments: [] });
    expect((await optIn(granted, true)).statusCode).toBe(204);
    expect(await me(granted)).toMatchObject({ experiments: ["news"], enabledExperiments: ["news"] });

    const prefs = (await call("GET", "/api/v1/news/prefs", granted)).json().data;
    expect(prefs.kommuner).toEqual(["kommune:0561"]);
    // Esbjerg's local press and police, on the GET as on the PUT below.
    expect(prefs.categories.map((c: { kind: string }) => c.kind)).toEqual(["local", "national", "police", "all"]);
    expect(prefs.categories[0].sourceIds).toEqual(["dr-syd", "tvsyd"]);
    expect(prefs.categories[2].sourceIds).toEqual(["politi-sydsoenderjylland", "rigspolitiet", "nsk"]);

    // Changed by the reader, then switched off and on: the prefill does not come back.
    await call("PUT", "/api/v1/news/prefs", granted, { kommuner: [], mutedSourceIds: [] });
    await optIn(granted, false);
    expect((await me(granted)).enabledExperiments).toEqual([]);
    await optIn(granted, true);
    expect((await call("GET", "/api/v1/news/prefs", granted)).json().data.kommuner).toEqual([]);
  });

  it("is switched off by revoking the grant, and stays off on a re-grant", async () => {
    const siteAdmin = await createUser({ admin: true });
    cookies[siteAdmin.id] = await signIn(siteAdmin.id);
    const grant = (enabled: boolean) =>
      call("PUT", `/api/v1/admin/users/${granted.id}/features/news`, siteAdmin, { enabled });

    expect((await grant(false)).statusCode).toBe(200);
    expect(await me(granted)).toMatchObject({ experiments: [], enabledExperiments: [] });
    await grant(true);
    expect(await me(granted)).toMatchObject({ experiments: ["news"], enabledExperiments: [] });
  });
});

describe("/api/v1/news/prefs", () => {
  it("is 403 without the news grant", async () => {
    expect((await call("GET", "/api/v1/news/prefs", stranger)).statusCode).toBe(403);
    expect(
      (await call("PUT", "/api/v1/news/prefs", stranger, { kommuner: [], mutedSourceIds: [] })).statusCode,
    ).toBe(403);
  });

  it("keeps the known kommuner and outlets, drops the rest, and answers with the categories and chips", async () => {
    const res = await call("PUT", "/api/v1/news/prefs", granted, {
      kommuner: ["kommune:0657", "kommune:0740", "kommune:9999", "land:gl", "kommune:0657"],
      mutedSourceIds: ["knr", "et-nedlagt-medie"],
    });
    expect(res.statusCode).toBe(200);
    const body = res.json().data;
    expect(body.kommuner).toEqual(["kommune:0657", "kommune:0740", "land:gl"]);
    expect(body.mutedSourceIds).toEqual(["knr"]);
    expect(body.chips.map((c: { kind: string; kommuner: string[] }) => [c.kind, c.kommuner])).toEqual([
      ["local", ["kommune:0657", "kommune:0740"]],
      ["local", ["land:gl"]],
      ["national", []],
      ["all", []],
    ]);
    expect(body.chips[1].sourceIds).toEqual(["politi-groenland", "sermitsiaq"]);

    const PRESS = ["dr", "politiken", "jyllands-posten", "information", "altinget", "ekstra-bladet", "bt"];
    expect(body.categories).toEqual([
      { kind: "local", sourceIds: ["dr-vest", "tvmidtvest", "sermitsiaq"] },
      { kind: "national", sourceIds: PRESS },
      { kind: "police", sourceIds: ["politi-midtvestjylland", "politi-groenland", "rigspolitiet", "nsk"] },
      {
        kind: "all",
        sourceIds: ["dr-vest", "tvmidtvest", "sermitsiaq", ...PRESS, "politi-midtvestjylland", "politi-groenland", "rigspolitiet", "nsk"],
      },
    ]);

    // And the same document on the next read.
    expect((await call("GET", "/api/v1/news/prefs", granted)).json().data).toEqual(body);
  });
});
