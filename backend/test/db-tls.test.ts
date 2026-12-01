import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { config, resetConfig } from "../src/config.ts";
import { databaseSsl } from "../src/db/tls.ts";

const saved = { ...process.env };
afterEach(() => {
  for (const name of ["NODE_ENV", "DATABASE_CA_FILE", "DATABASE_TLS_DISABLED", "THETA_MASTER_KEYS"]) {
    if (saved[name] === undefined) delete process.env[name];
    else process.env[name] = saved[name];
  }
  resetConfig();
});

describe("databaseSsl", () => {
  it("is off without a CA file", () => {
    expect(databaseSsl({})).toBe(false);
  });

  it("verifies against the CA file when one is given", () => {
    const dir = mkdtempSync(join(tmpdir(), "theta-ca-"));
    const file = join(dir, "ca.crt");
    writeFileSync(file, "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n");
    expect(databaseSsl({ DATABASE_CA_FILE: file })).toEqual({
      ca: "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n",
      rejectUnauthorized: true,
    });
  });

  it("fails loudly on a missing CA file", () => {
    expect(() => databaseSsl({ DATABASE_CA_FILE: "/nonexistent/ca.crt" })).toThrow(/ENOENT/);
  });
});

describe("production guard", () => {
  const prodKeys = `k1:${Buffer.alloc(32, 9).toString("base64")}`;

  it("refuses to boot without a CA file", () => {
    Object.assign(process.env, { NODE_ENV: "production", THETA_MASTER_KEYS: prodKeys });
    delete process.env.DATABASE_CA_FILE;
    delete process.env.DATABASE_TLS_DISABLED;
    resetConfig();
    expect(() => config()).toThrow(/DATABASE_CA_FILE must be set in production/);
  });

  it("boots without one only when TLS is disabled explicitly", () => {
    Object.assign(process.env, {
      NODE_ENV: "production",
      THETA_MASTER_KEYS: prodKeys,
      DATABASE_TLS_DISABLED: "1",
    });
    delete process.env.DATABASE_CA_FILE;
    resetConfig();
    expect(() => config()).not.toThrow(/DATABASE_CA_FILE/);
  });
});
