import { afterEach, describe, expect, it } from "vitest";
import { config, resetConfig } from "../src/config.ts";
import { DEV_MASTER_KEYS } from "../src/crypto/key-ring.ts";

const SECRET_B64 = Buffer.alloc(32, 7).toString("base64");
const saved = { ...process.env };

afterEach(() => {
  for (const name of ["THETA_MASTER_KEYS", "THETA_ACTIVE_KEY_ID", "NODE_ENV", "DATABASE_TLS_DISABLED"]) {
    if (saved[name] === undefined) delete process.env[name];
    else process.env[name] = saved[name];
  }
  resetConfig();
});

function load(env: Record<string, string>): () => unknown {
  Object.assign(process.env, env);
  resetConfig();
  return () => config();
}

describe("THETA_MASTER_KEYS", () => {
  it("parses a two-key ring", () => {
    const cfg = load({
      THETA_MASTER_KEYS: `k1:${SECRET_B64},k2:${Buffer.alloc(32, 8).toString("base64")}`,
      THETA_ACTIVE_KEY_ID: "k2",
    })() as ReturnType<typeof config>;
    expect([...cfg.masterKeys.keys()]).toEqual(["k1", "k2"]);
    expect(cfg.activeKeyId).toBe("k2");
  });

  it("refuses an active key id that is not in the ring", () => {
    expect(load({ THETA_MASTER_KEYS: `k1:${SECRET_B64}`, THETA_ACTIVE_KEY_ID: "k2" })).toThrow(
      /THETA_ACTIVE_KEY_ID=k2 is not in THETA_MASTER_KEYS/,
    );
  });

  it("refuses a key that is not 32 bytes, without echoing it", () => {
    const short = Buffer.alloc(16, 7).toString("base64");
    const run = load({ THETA_MASTER_KEYS: `k1:${short}`, THETA_ACTIVE_KEY_ID: "k1" });
    expect(run).toThrow(/k1 must be 32 bytes/);
    try {
      run();
    } catch (e) {
      expect(String(e)).not.toContain(short);
    }
  });

  it("refuses a duplicate key id and a malformed entry, without echoing it", () => {
    expect(
      load({ THETA_MASTER_KEYS: `k1:${SECRET_B64},k1:${SECRET_B64}`, THETA_ACTIVE_KEY_ID: "k1" }),
    ).toThrow(/k1 appears twice/);
    const run = load({ THETA_MASTER_KEYS: SECRET_B64, THETA_ACTIVE_KEY_ID: "k1" });
    expect(run).toThrow(/entry 1 is not "kid:base64"/);
    try {
      run();
    } catch (e) {
      expect(String(e)).not.toContain(SECRET_B64);
    }
  });

  it("refuses the dev key anywhere in a production ring, not only as the whole ring", () => {
    const devEntry = DEV_MASTER_KEYS; // "k1:<dev bytes>"
    expect(
      load({
        NODE_ENV: "production",
        THETA_MASTER_KEYS: `${devEntry},k2:${SECRET_B64}`,
        THETA_ACTIVE_KEY_ID: "k2",
        DATABASE_TLS_DISABLED: "1",
      }),
    ).toThrow(/THETA_MASTER_KEYS must be set in production/);
  });

  it("refuses the dev ring in production", () => {
    expect(
      load({
        NODE_ENV: "production",
        THETA_MASTER_KEYS: DEV_MASTER_KEYS,
        THETA_ACTIVE_KEY_ID: "k1",
      }),
    ).toThrow(/THETA_MASTER_KEYS must be set in production/);
  });
});
