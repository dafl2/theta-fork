import { afterAll, describe, expect, it } from "vitest";
import {
  hashPassword,
  legacyPbkdf2Hash,
  parseLegacyAlgorithm,
  verifyPassword,
} from "../src/auth/password.ts";
import { admin, closeFactories, createUser } from "./factories.ts";

afterAll(async () => {
  await closeFactories();
});

/**
 * The golden vector.
 *
 * Produced by the LIVE Discourse's own hasher on 2026-08-17:
 *
 *   bin/rails runner 'puts PasswordHasher.hash_password(
 *     password: "correct horse battery staple",
 *     salt: "ba12d62c9b91a3ae37a3963a42f9b7d1",
 *     algorithm: "$pbkdf2-sha256$i=600000,l=32$")'
 *
 * If this fails, 100,965 existing accounts cannot log in. It is a release
 * blocker, not a flaky test.
 */
const VECTOR = {
  password: "correct horse battery staple",
  salt: "ba12d62c9b91a3ae37a3963a42f9b7d1",
  iterations: 600_000,
  hash: "b744f5a3ab06f06f157cc3973bd0d1c0e6be54694c564c23ce1670bc09ce9970",
};

describe("legacy Discourse passwords", () => {
  it("reproduces Discourse's own PBKDF2 output exactly", async () => {
    const computed = await legacyPbkdf2Hash(
      VECTOR.password,
      VECTOR.salt,
      VECTOR.iterations,
    );
    expect(computed).toBe(VECTOR.hash);
  });

  it("treats the salt as ASCII, not as hex", async () => {
    // The salt LOOKS like 32 hex characters. Decoding it would give 16 bytes
    // and a different key — the single most likely way to get this wrong.
    const wrong = await legacyPbkdf2Hash(
      VECTOR.password,
      Buffer.from(VECTOR.salt, "hex").toString("latin1"),
      VECTOR.iterations,
    );
    expect(wrong).not.toBe(VECTOR.hash);
  });

  it("verifies a legacy credential and asks to be rehashed", async () => {
    const result = await verifyPassword(
      {
        algorithm: "pbkdf2_sha256",
        hash: VECTOR.hash,
        salt: VECTOR.salt,
        iterations: VECTOR.iterations,
      },
      VECTOR.password,
    );
    expect(result).toEqual({ ok: true, needsRehash: true });
  });

  it("rejects a wrong password without asking to be rehashed", async () => {
    const result = await verifyPassword(
      {
        algorithm: "pbkdf2_sha256",
        hash: VECTOR.hash,
        salt: VECTOR.salt,
        iterations: VECTOR.iterations,
      },
      "not the password",
    );
    expect(result).toEqual({ ok: false, needsRehash: false });
  });

  it("refuses to import an algorithm string it cannot verify", () => {
    expect(parseLegacyAlgorithm("$pbkdf2-sha256$i=600000,l=32$")).toEqual({
      iterations: 600_000,
    });
    // Failing loudly is the point: silently importing an unverifiable
    // credential locks that user out with no signal.
    expect(() => parseLegacyAlgorithm("$pbkdf2-sha512$i=64000,l=32$")).toThrow();
    expect(() => parseLegacyAlgorithm("$pbkdf2-sha256$i=600000,l=64$")).toThrow();
    expect(() => parseLegacyAlgorithm("$bcrypt$v=2b$")).toThrow();
  });
});

describe("argon2 passwords", () => {
  it("round-trips and does not ask to be rehashed", async () => {
    const hash = await hashPassword("hemmeligt123");
    expect(hash.startsWith("$argon2id$")).toBe(true);

    expect(await verifyPassword({ algorithm: "argon2id", hash }, "hemmeligt123"))
      .toEqual({ ok: true, needsRehash: false });
    expect(await verifyPassword({ algorithm: "argon2id", hash }, "forkert"))
      .toEqual({ ok: false, needsRehash: false });
  });
});

describe("the schema's password shape", () => {
  it("refuses a legacy row missing its salt or iteration count", async () => {
    // The CHECK constraint is what stops a half-migrated credential from
    // existing at all, rather than failing at login time.
    await expect(
      createUser({ passwordAlgorithm: "pbkdf2_sha256", passwordHash: VECTOR.hash }),
    ).rejects.toThrow(/users_password_algorithm_shape/);
  });

  it("accepts a complete legacy row", async () => {
    const user = await createUser({
      passwordAlgorithm: "pbkdf2_sha256",
      passwordHash: VECTOR.hash,
      legacyPasswordSalt: VECTOR.salt,
      legacyPasswordIterations: VECTOR.iterations,
    });
    const [row] = await admin<{ algorithm: string }[]>`
      SELECT password_algorithm AS algorithm FROM users WHERE id = ${user.id}`;
    expect(row?.algorithm).toBe("pbkdf2_sha256");
  });
});
