import { pbkdf2 as pbkdf2Cb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import argon2 from "argon2";
import { passwordWork, type PasswordWorkTicket } from "./password-work.ts";

const pbkdf2 = promisify(pbkdf2Cb);

/**
 * PASSWORDS — argon2id now, Discourse's PBKDF2 once, then never again.
 *
 * WHAT DISCOURSE ACTUALLY STORES (verified against the live stage database on
 * 2026-08-17, not guessed):
 *
 *   $ SELECT password_algorithm, password_salt, length(password_hash)
 *       FROM user_passwords LIMIT 1;
 *   algorithm: "$pbkdf2-sha256$i=600000,l=32$"
 *   salt:      "ba12d62c9b91a3ae37a3963a42f9b7d1"   (32 chars)
 *   hash:      64 hex chars
 *
 *   $ SELECT password_algorithm, count(*) FROM user_passwords GROUP BY 1;
 *   "$pbkdf2-sha256$i=600000,l=32$" => 100965      (every single account)
 *
 * NOTE: passwords are NOT on `users` in current Discourse — `users.password_hash`
 * does not exist; the columns live on `user_passwords`. The data migration
 * reads that table.
 *
 * The algorithm string is PHC-format id+params (`lib/password_hasher.rb`), and
 * the digest is (`lib/pbkdf2.rb`):
 *
 *     OpenSSL::KDF.pbkdf2_hmac(password, salt: salt, iterations: i,
 *                              length: l, hash: "sha256").unpack1("H*")
 *
 * TWO THINGS THAT ARE EASY TO GET WRONG AND ARE THEREFORE ASSERTED IN TESTS:
 *
 *   1. THE SALT IS USED AS AN ASCII STRING, NOT DECODED FROM HEX. It looks
 *      like 32 hex characters, so the obvious mistake is to `Buffer.from(salt,
 *      "hex")` and get 16 bytes. Ruby passes the String straight through, so
 *      the salt is 32 BYTES of ASCII.
 *   2. The stored hash is LOWERCASE HEX of the raw derived key, not base64.
 *
 * GOLDEN VECTOR (produced by the live Discourse's own PasswordHasher):
 *   password   "correct horse battery staple"
 *   salt       "ba12d62c9b91a3ae37a3963a42f9b7d1"
 *   algorithm  "$pbkdf2-sha256$i=600000,l=32$"
 *   hash       b744f5a3ab06f06f157cc3973bd0d1c0e6be54694c564c23ce1670bc09ce9970
 * `test/auth.test.ts` reproduces it. If that test ever fails, no legacy user
 * can log in — treat it as a release blocker.
 *
 * The schema's shape vs Discourse's: `users.legacy_password_iterations` is an
 * integer, not the whole PHC string, because `l` and the digest are constants
 * across all 100,965 rows. `parseLegacyAlgorithm()` below is what the data
 * migration must run over every row, and it THROWS on anything that is not
 * `pbkdf2-sha256` with `l=32` — a deliberate bet on the census above, so a row
 * whose algorithm string differs stops the import instead of being guessed at.
 * Silently importing a row we cannot verify would lock that user out with no
 * signal.
 *
 * Rehashing: a successful legacy login rehashes to argon2id inside the same
 * request — it is the only moment the plaintext exists — and nulls the legacy
 * columns. Nothing else in the system may read them.
 */

/**
 * argon2id, library defaults (m=64MiB, t=3, p=4). The PHC string self-describes.
 *
 * Every KDF this file runs for a request goes through `passwordWork`
 * (./password-work.ts), which bounds how many run at once and refuses with a
 * `429` when its queue is full. `ticket` is what the route got from
 * `passwordWork.admit()`; it collects the time spent queued, for the floor.
 */
export function hashPassword(plaintext: string, ticket?: PasswordWorkTicket): Promise<string> {
  return passwordWork.run(() => argon2.hash(plaintext, { type: argon2.argon2id }), ticket);
}

/** The stored credential, in whichever of the two schemes the account is on. */
export type StoredPassword =
  | { algorithm: "argon2id"; hash: string }
  | {
      algorithm: "pbkdf2_sha256";
      hash: string;
      salt: string;
      iterations: number;
    };

export interface VerifyResult {
  ok: boolean;
  /** True when the caller must persist a fresh argon2id hash for this user. */
  needsRehash: boolean;
}

export async function verifyPassword(
  stored: StoredPassword,
  plaintext: string,
  ticket?: PasswordWorkTicket,
): Promise<VerifyResult> {
  if (stored.algorithm === "argon2id") {
    // The `catch` is inside the work: a refusal by the limiter is not a wrong password.
    const ok = await passwordWork.run(() => argon2.verify(stored.hash, plaintext).catch(() => false), ticket);
    return { ok, needsRehash: false };
  }

  const ok = await passwordWork.run(() => verifyLegacyPbkdf2(stored, plaintext), ticket);
  return { ok, needsRehash: ok };
}

async function verifyLegacyPbkdf2(
  stored: Extract<StoredPassword, { algorithm: "pbkdf2_sha256" }>,
  plaintext: string,
): Promise<boolean> {
  if (!stored.salt || !stored.iterations || !stored.hash) return false;

  const derived = await pbkdf2(
    plaintext,
    // The salt is the ASCII string, NOT hex-decoded. See the header.
    Buffer.from(stored.salt, "utf8"),
    stored.iterations,
    LEGACY_KEY_LENGTH,
    LEGACY_DIGEST,
  );

  const expected = Buffer.from(stored.hash, "hex");
  if (expected.length !== derived.length) return false;
  return timingSafeEqual(derived, expected);
}

/** The only PBKDF2 shape any Theta account has ever used. */
export const LEGACY_DIGEST = "sha256";
export const LEGACY_KEY_LENGTH = 32;

/**
 * Parse Discourse's `user_passwords.password_algorithm` PHC string into the
 * two facts our schema keeps. THROWS on anything unexpected — the data
 * migration must not silently import a credential it cannot verify.
 *
 *   "$pbkdf2-sha256$i=600000,l=32$" -> { iterations: 600000 }
 */
export function parseLegacyAlgorithm(algorithm: string): { iterations: number } {
  const match = /^\$pbkdf2-sha256\$i=(\d+),l=(\d+)\$$/.exec(algorithm.trim());
  if (!match) {
    throw new Error(
      `Unsupported legacy password algorithm ${JSON.stringify(algorithm)}: ` +
        "only $pbkdf2-sha256$i=<n>,l=32$ can be verified by this service.",
    );
  }
  const iterations = Number(match[1]);
  const length = Number(match[2]);
  if (length !== LEGACY_KEY_LENGTH) {
    throw new Error(
      `Unsupported legacy password key length l=${length}; expected ${LEGACY_KEY_LENGTH}.`,
    );
  }
  if (!Number.isInteger(iterations) || iterations < 1) {
    throw new Error(`Unsupported legacy password iteration count i=${match[1]}.`);
  }
  return { iterations };
}

/**
 * Compute a legacy hash. Exists for the golden-vector test and for the data
 * migration's own verification pass — never for storing a new password.
 */
export async function legacyPbkdf2Hash(
  plaintext: string,
  salt: string,
  iterations: number,
): Promise<string> {
  const derived = await pbkdf2(
    plaintext,
    Buffer.from(salt, "utf8"),
    iterations,
    LEGACY_KEY_LENGTH,
    LEGACY_DIGEST,
  );
  return derived.toString("hex");
}

/**
 * The miss path must cost what the hit path costs.
 *
 * `POST /sessions` answers `401 invalidCredentials` identically for "no such
 * account" and "wrong password" — that much the legacy handler already got
 * right, and its comment says so. What it did NOT do is spend the same TIME on
 * the two: with no candidate row it returned immediately, while a real account
 * cost an argon2id verification (~100 ms by design, and ~300 ms for a
 * not-yet-rehashed PBKDF2 account). A response that is two orders of magnitude
 * faster for an unknown address is an account-enumeration oracle wearing the
 * right status code, and it is measurable over the internet, not just on
 * localhost.
 *
 * So the miss path verifies the submitted password against a REAL argon2id
 * hash of a value nobody holds. `argon2.verify` does the full KDF before it
 * can fail, so the work is the work — not a `setTimeout`, which is a
 * constant-time claim built on a scheduler that is not.
 *
 * What this does not fix: a legacy PBKDF2 account verifies more slowly than
 * either an argon2id account or a miss. That is not "the safe direction" — at
 * cutover EVERY account is migrated, so slow means "registered" and fast means
 * "not". The floor in `holdUntilFloor` below is what closes it; this dummy is
 * what keeps the floor honest by making sure real work happens underneath it.
 *
 * The hash is computed ONCE, lazily, and kept for the life of the process: it
 * is a constant, and hashing it per miss would double the cost of the very
 * path this is equalising.
 */
const DUMMY_PLAINTEXT =
  "theta-no-such-account-8f21c0d4e5b6a7f8-do-not-use-as-a-password";

let dummyHash: Promise<string> | null = null;

/**
 * Make the dummy hash. The server does it AT BOOT (src/index.ts), before it
 * listens: made on first use instead, the first sign-ins for unknown
 * addresses on a fresh process paid for a hash AND a verification, and were
 * measurably slower than the ones for real accounts. Still made on demand
 * where nothing booted (tests, tools) or the boot's attempt failed, and then
 * ON THE ASKING REQUEST'S OWN PLACE (`ticket`): without it a full limiter
 * refused the request here, after its attempt was charged and its account
 * looked up, and only when the address was unknown.
 */
export function prepareDummyHash(ticket?: PasswordWorkTicket): Promise<string> {
  // A hash the limiter refused is not kept: the next call tries again.
  dummyHash ??= hashPassword(DUMMY_PLAINTEXT, ticket).catch((error: unknown) => {
    dummyHash = null;
    throw error;
  });
  return dummyHash;
}

/**
 * Burn one password verification, then report failure. Call it on every path
 * where there is no credential to check — no account, a soft-deleted account,
 * an account with no password set at all.
 */
export async function verifyAgainstDummy(plaintext: string, ticket?: PasswordWorkTicket): Promise<false> {
  // Awaited BEFORE taking a slot: making it needs one itself.
  const hash = await prepareDummyHash(ticket);
  await passwordWork.run(() => argon2.verify(hash, plaintext).catch(() => false), ticket);
  return false;
}

/**
 * What the dummy verification alone cannot equalise, and the floor that does.
 *
 * The dummy above equalises the miss path against ARGON2ID. That is the wrong
 * comparison for the state this service ships into: `user_passwords` is
 * 100,965 rows of `$pbkdf2-sha256$i=600000,l=32$` and ZERO argon2id, so on
 * cutover day essentially every real account verifies with PBKDF2 while every
 * unknown address verifies with argon2id. Measured on this host, best of
 * seven: argon2id verify 47-57 ms, PBKDF2-HMAC-SHA256 at 600,000 iterations
 * 82 ms. Probe `POST /sessions` with a wrong password and take the minimum of
 * twenty samples and SLOW means "this address has an account" — for
 * essentially every account, at the exact moment the surface goes live. The
 * gap only shrinks as accounts sign in once and rehash, which is backwards
 * from when it matters.
 *
 * There is no arrangement of REAL WORK that closes it. Making the miss path
 * run PBKDF2-600k instead simply inverts the oracle onto the (growing) set of
 * rehashed accounts; running both makes the miss the slowest path of all.
 * What actually equalises three different costs is a common DEADLINE above all
 * of them.
 *
 * SO THE REFUSAL IS RELEASED AT A FIXED AGE, NOT AFTER A FIXED AMOUNT OF WORK.
 * This is deliberately NOT the thing the header above rejects: the KDF still
 * runs on every path (a floor with no work behind it is a constant-time claim
 * resting on a scheduler), and the floor sits on TOP of it, at roughly twice
 * the slowest verification this corpus can produce. Every failed sign-in — no
 * such address, wrong password, legacy or argon2id — is therefore released at
 * the same age, and the only signal left is scheduler jitter, which is the
 * same distribution on all three paths.
 *
 * IT APPLIES TO THE REFUSALS, NOT TO SUCCESS. A correct password is not an
 * enumeration probe: the caller who can produce one already knows the account
 * exists. Flooring it would only make every real login slower.
 *
 * 150 ms is chosen against the measurement above (82 ms), not picked round: it
 * has to stay above the slowest verification on a box under load, and it has
 * to be small enough that a person who mistyped their password does not notice
 * it. If a future KDF parameter change pushes a verification past it, the
 * equalisation degrades to the raw difference — so the number moves with the
 * parameters, and `test/api-v1-auth.test.ts` measures the legacy arm against
 * the miss arm at the REAL iteration count to catch it.
 */
export const REFUSAL_FLOOR_MS = 150;

/**
 * Hold the current refusal until it is `REFUSAL_FLOOR_MS` old.
 *
 * TIME SPENT QUEUED FOR PASSWORD WORK DOES NOT COUNT TOWARDS THE AGE
 * (OSO-1616). The queue is the same for every path, but once a wait has used
 * the floor up, what is left to see is the raw cost of the KDF that followed,
 * and that differs between a legacy account, an argon2id one and no account.
 * So a queued refusal is released at "the wait, then the floor".
 */
export async function holdUntilFloor(startedAt: bigint, ticket?: PasswordWorkTicket): Promise<void> {
  const elapsedMs = Number(process.hrtime.bigint() - startedAt - (ticket?.waitedNs ?? 0n)) / 1e6;
  const remaining = REFUSAL_FLOOR_MS - elapsedMs;
  if (remaining <= 0) return;
  await new Promise((resolve) => setTimeout(resolve, Math.ceil(remaining)));
}
