import { afterEach, describe, expect, it } from "vitest";
import { DmKeysUnavailableError } from "../src/crypto/dm/errors.ts";
import {
  keyProvider,
  localProvider,
  openBaoProvider,
  setKeyProviderForTest,
  type KeyProvider,
} from "../src/crypto/dm/kek.ts";
import { OpenBaoRefused, type OpenBaoClient } from "../src/crypto/dm/openbao.ts";

const KEK = Buffer.alloc(32, 3);

describe("localProvider", () => {
  it("wraps a fresh 32-byte key, and unwraps it", async () => {
    const p = localProvider(KEK);
    const { key, wrapped } = await p.newDataKey();
    expect(key).toHaveLength(32);
    expect(wrapped.startsWith("local:v1:")).toBe(true);
    expect(wrapped).not.toContain(key.toString("base64url"));
    expect(await p.unwrap([wrapped])).toEqual([key]);
  });

  it("answers null for a key wrapped under another KEK, or in another format", async () => {
    const { wrapped } = await localProvider(Buffer.alloc(32, 4)).newDataKey();
    expect(await localProvider(KEK).unwrap([wrapped, "vault:v1:abc", "local:v1:AAAA"])).toEqual([null, null, null]);
  });

  it("rewraps to a new value that unwraps to the same key", async () => {
    const p = localProvider(KEK);
    const { key, wrapped } = await p.newDataKey();
    const [again] = await p.rewrap([wrapped]);
    expect(again).not.toBe(wrapped);
    expect(await p.unwrap([again!])).toEqual([key]);
    await expect(p.rewrap(["local:v1:AAAA"])).rejects.toBeInstanceOf(DmKeysUnavailableError);
  });
});

describe("openBaoProvider", () => {
  const refusing: OpenBaoClient = {
    datakey: () => Promise.reject(new OpenBaoRefused(403, "transit-dm/datakey/plaintext/theta-dm")),
    decrypt: () => Promise.reject(new OpenBaoRefused(403, "transit-dm/decrypt/theta-dm")),
    rewrap: () => Promise.reject(new OpenBaoRefused(403, "transit-dm/rewrap/theta-dm")),
    probe: () => Promise.reject(new OpenBaoRefused(403, "auth/token/lookup-self")),
  };

  it("turns a refusal into DmKeysUnavailableError for requests — never a fallback", async () => {
    const p = openBaoProvider(refusing);
    await expect(p.newDataKey()).rejects.toBeInstanceOf(DmKeysUnavailableError);
    await expect(p.unwrap(["vault:v1:x"])).rejects.toBeInstanceOf(DmKeysUnavailableError);
  });

  it("hands the rotation job the refusal as it is", async () => {
    await expect(openBaoProvider(refusing).rewrap(["vault:v1:x"])).rejects.toBeInstanceOf(OpenBaoRefused);
  });
});

describe("keyProvider", () => {
  afterEach(() => setKeyProviderForTest(null));

  it("is the local provider in the test environment", () => {
    expect(keyProvider().name).toBe("local");
  });

  it("can be replaced by a test", () => {
    const stub: KeyProvider = { ...localProvider(KEK), name: "openbao" };
    setKeyProviderForTest(stub);
    expect(keyProvider()).toBe(stub);
  });
});
