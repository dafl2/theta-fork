import { describe, it, expect } from "vitest";
import { profileHref, parseUserId } from "@/lib/profileHref";

/**
 * `/profil/` IS ID-ADDRESSED — the regression these tests exist for
 *
 * `COLLISIONS` is not invented data. It is the first three rows of
 *
 *     SELECT a.id AS numeric_username_owner, b.id AS collides_with
 *       FROM users b JOIN users a ON b.username = a.id::text AND a.id <> b.id;
 *
 * against `theta_port` — ten rows, and every one of them a REAL migrated Theta
 * account (the ~100k readable handles in that database are seeded demo data).
 *
 * Read the first row as: user 179's USERNAME is the string "10001", and 10001
 * is also a real, different user's ID. So `/profil/10001` under the old
 * username-addressed route opened user 179's profile, and under the new
 * id-addressed route opens user 10001's. Both are defensible in isolation;
 * what is NOT defensible is a route that tries to accept both, because for
 * these ten it must choose, silently, and it will be wrong half the time.
 *
 * Hence: the link builder is fed an ID, never a handle, and the route parser
 * refuses everything that is not an id rather than falling back.
 */
const COLLISIONS = [
  { numericUsernameOwner: 179, username: "10001", collidesWith: 10001 },
  { numericUsernameOwner: 178, username: "10177", collidesWith: 10177 },
  { numericUsernameOwner: 181, username: "10181", collidesWith: 10181 },
];

describe("profileHref", () => {
  it("addresses a profile by id", () => {
    expect(profileHref(181)).toBe("/profil/181");
  });

  it.each(COLLISIONS)(
    "builds /profil/$numericUsernameOwner for the owner of the numeric username $username, never /profil/$username",
    ({ numericUsernameOwner, username }) => {
      const href = profileHref(numericUsernameOwner);
      expect(href).toBe(`/profil/${numericUsernameOwner}`);
      // The whole point: the handle would have addressed SOMEBODY ELSE.
      expect(href).not.toBe(`/profil/${username}`);
    },
  );

  it("returns null when there is nobody to link to", () => {
    // Anonymous post, deleted author, the event serializer's `id: 0`
    // placeholder — each renders the name unlinked and must never fall back
    // to a handle.
    expect(profileHref(null)).toBeNull();
    expect(profileHref(undefined)).toBeNull();
    expect(profileHref(0)).toBeNull();
    expect(profileHref(-1)).toBeNull();
    expect(profileHref(1.5)).toBeNull();
  });
});

describe("parseUserId", () => {
  it("accepts a plain positive integer", () => {
    expect(parseUserId("181")).toBe(181);
    expect(parseUserId("10181")).toBe(10181);
  });

  it.each(COLLISIONS)(
    "reads $username as the ID $collidesWith and never as a username",
    ({ username, collidesWith }) => {
      // The segment is numeric, so it is an id — that is the RULING, and the
      // cost of it (an old `/profil/10181` link now opens a different person)
      // is the one O-21 accepted for stale links. What must not happen is the
      // route quietly trying the username first.
      expect(parseUserId(username)).toBe(collidesWith);
    },
  );

  it("refuses a username outright rather than resolving it", () => {
    for (const handle of [
      "nielsoerbaek",
      "helle_jeppesen_9aef",
      "ux-tester",
      "anonym",
    ]) {
      expect(parseUserId(handle)).toBeNull();
    }
  });

  it("refuses the shapes Number() would have accepted", () => {
    // Every one of these coerces to a number, and every one of them would
    // therefore have addressed a different person than the segment reads as.
    expect(Number("1e3")).toBe(1000);
    expect(Number(" 12")).toBe(12);
    expect(Number("0x0c")).toBe(12);
    expect(Number("+7")).toBe(7);
    for (const raw of ["1e3", " 12", "0x0c", "+7", "12abc", "1.0", "01", ""]) {
      expect(parseUserId(raw)).toBeNull();
    }
  });

  it("refuses 0 and negatives, which are ids nothing has", () => {
    expect(parseUserId("0")).toBeNull();
    expect(parseUserId("-1")).toBeNull();
  });

  it("refuses an integer too large to be exact", () => {
    // A 16-digit legacy username (`SecureRandom.random_number(10**16)`, Q14)
    // is numeric and past Number.MAX_SAFE_INTEGER, so it must not silently
    // round into some other row's id.
    expect(parseUserId("90071992547409999")).toBeNull();
  });
});
