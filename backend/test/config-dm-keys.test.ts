import { afterEach, describe, expect, it } from "vitest";
import { config, resetConfig } from "../src/config.ts";
import { DEV_DM_LOCAL_KEK } from "../src/crypto/dm/local-kek.ts";

const REAL_RING = `k1:${Buffer.alloc(32, 7).toString("base64")}`;
const STAGE_KEK = Buffer.alloc(32, 4).toString("base64");
const NAMES = [
  "NODE_ENV", "THETA_MASTER_KEYS", "THETA_ACTIVE_KEY_ID", "DATABASE_TLS_DISABLED",
  "SENTRY_ENVIRONMENT", "DM_KEY_PROVIDER", "DM_LOCAL_KEK",
  "OPENBAO_ADDR", "OPENBAO_AUTH",
];
const saved = Object.fromEntries(NAMES.map((n) => [n, process.env[n]]));

afterEach(() => {
  for (const name of NAMES) {
    if (saved[name] === undefined) delete process.env[name];
    else process.env[name] = saved[name];
  }
  resetConfig();
});

function load(env: Record<string, string>): () => ReturnType<typeof config> {
  Object.assign(process.env, env);
  resetConfig();
  return () => config();
}

const PROD = {
  NODE_ENV: "production",
  THETA_MASTER_KEYS: REAL_RING,
  THETA_ACTIVE_KEY_ID: "k1",
  DATABASE_TLS_DISABLED: "1",
};

describe("DM key provider config", () => {
  it("defaults to local with the dev KEK outside production", () => {
    const cfg = load({})();
    expect(cfg.DM_KEY_PROVIDER).toBe("local");
    expect(cfg.dmLocalKek).toEqual(Buffer.from(DEV_DM_LOCAL_KEK, "base64"));
  });

  it("refuses DM_KEY_PROVIDER=local in production", () => {
    expect(load({ ...PROD, DM_KEY_PROVIDER: "local", DM_LOCAL_KEK: STAGE_KEK })).toThrow(
      /DM_KEY_PROVIDER=local is refused in production/,
    );
  });

  it("allows local on stage with stage's own KEK", () => {
    const cfg = load({ ...PROD, SENTRY_ENVIRONMENT: "stage", DM_KEY_PROVIDER: "local", DM_LOCAL_KEK: STAGE_KEK })();
    expect(cfg.dmLocalKek).toEqual(Buffer.alloc(32, 4));
  });

  it("refuses the dev KEK on stage", () => {
    expect(load({ ...PROD, SENTRY_ENVIRONMENT: "stage", DM_KEY_PROVIDER: "local" })).toThrow(
      /DM_LOCAL_KEK must be set on stage/,
    );
  });

  it("refuses openbao without an address, and static-token auth in production", () => {
    expect(load({ DM_KEY_PROVIDER: "openbao" })).toThrow(/requires OPENBAO_ADDR/);
    expect(
      load({ ...PROD, DM_KEY_PROVIDER: "openbao", OPENBAO_ADDR: "https://openbao.openbao.svc:8200", OPENBAO_AUTH: "token" }),
    ).toThrow(/OPENBAO_AUTH=token is for tests and development/);
  });

  it("refuses a KEK that is not 32 bytes, without echoing it", () => {
    const short = Buffer.alloc(16, 9).toString("base64");
    const run = load({ DM_LOCAL_KEK: short });
    expect(run).toThrow(/DM_LOCAL_KEK must be 32 bytes/);
    try {
      run();
    } catch (e) {
      expect(String(e)).not.toContain(short);
    }
  });
});
