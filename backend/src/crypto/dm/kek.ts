import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { config, type Config } from "../../config.ts";
import { DmKeysUnavailableError } from "./errors.ts";
import { openBaoClient, OpenBaoRefused, type OpenBaoClient } from "./openbao.ts";

/**
 * THE KEY-ENCRYPTION-KEY PROVIDER (DM spec §1, §3).
 *
 * A conversation's 32-byte data key is only ever stored WRAPPED
 * (`conversations.dek_wrapped`). Two providers wrap it:
 *
 *   openbao  Transit key `theta-dm`. The plaintext key exists only in this
 *            process's memory; every unwrap is in OpenBao's audit log.
 *            Production.
 *   local    AES-256-GCM under DM_LOCAL_KEK. Stage (its own KEK) and
 *            development (the fixed dev KEK). Refused in production.
 *
 * Selected by DM_KEY_PROVIDER, memoised per parsed config so `resetConfig()`
 * in a test starts clean.
 */
export interface WrappedDataKey {
  key: Buffer;
  wrapped: string;
}

export interface KeyProvider {
  readonly name: "openbao" | "local";
  newDataKey(): Promise<WrappedDataKey>;
  /** One batch; `null` for an entry that does not unwrap. Throws DmKeysUnavailableError when the provider cannot be asked. */
  unwrap(wrapped: readonly string[]): Promise<(Buffer | null)[]>;
  /** Re-wrap under the newest key version. The data keys do not change. */
  rewrap(wrapped: readonly string[]): Promise<string[]>;
  probe(): Promise<void>;
}

const LOCAL_PREFIX = "local:v1:";
const LOCAL_AAD = Buffer.from("theta-dm-data-key", "utf8");

export function localProvider(kek: Buffer): KeyProvider {
  const wrap = (key: Buffer): string => {
    const nonce = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", kek, nonce);
    cipher.setAAD(LOCAL_AAD);
    const ciphertext = Buffer.concat([cipher.update(key), cipher.final()]);
    return LOCAL_PREFIX + Buffer.concat([nonce, ciphertext, cipher.getAuthTag()]).toString("base64url");
  };
  const unwrapOne = (wrapped: string): Buffer | null => {
    if (!wrapped.startsWith(LOCAL_PREFIX)) return null;
    const raw = Buffer.from(wrapped.slice(LOCAL_PREFIX.length), "base64url");
    if (raw.length !== 12 + 32 + 16) return null;
    try {
      const decipher = createDecipheriv("aes-256-gcm", kek, raw.subarray(0, 12));
      decipher.setAAD(LOCAL_AAD);
      decipher.setAuthTag(raw.subarray(44));
      return Buffer.concat([decipher.update(raw.subarray(12, 44)), decipher.final()]);
    } catch {
      return null;
    }
  };
  return {
    name: "local",
    async newDataKey() {
      const key = randomBytes(32);
      return { key, wrapped: wrap(key) };
    },
    async unwrap(wrapped) {
      return wrapped.map(unwrapOne);
    },
    async rewrap(wrapped) {
      return wrapped.map((w, i) => {
        const key = unwrapOne(w);
        if (!key) throw new DmKeysUnavailableError(`local rewrap: entry ${i} does not unwrap`);
        return wrap(key);
      });
    },
    async probe() {},
  };
}

export function openBaoProvider(client: OpenBaoClient): KeyProvider {
  /**
   * A REFUSAL IS A MISCONFIGURATION, BUT TO A REQUEST IT IS THE SAME OUTAGE:
   * 503 and nothing written, never a plaintext fallback. `rewrap` is the
   * rotation job's, which wants the refusal as it is.
   */
  const asUnavailable = async <T>(what: string, fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof OpenBaoRefused) throw new DmKeysUnavailableError(`${what}: ${err.message}`, { cause: err });
      throw err;
    }
  };
  return {
    name: "openbao",
    newDataKey: () =>
      asUnavailable("datakey", async () => {
        const { plaintext, ciphertext } = await client.datakey();
        return { key: plaintext, wrapped: ciphertext };
      }),
    unwrap: (wrapped) => asUnavailable("decrypt", () => client.decrypt(wrapped)),
    rewrap: (wrapped) => client.rewrap(wrapped),
    probe: () => asUnavailable("probe", () => client.probe()),
  };
}

function providerFor(cfg: Config): KeyProvider {
  if (cfg.DM_KEY_PROVIDER === "local") return localProvider(cfg.dmLocalKek);
  return openBaoProvider(
    openBaoClient({
      addr: cfg.OPENBAO_ADDR,
      transitMount: cfg.OPENBAO_TRANSIT_MOUNT,
      keyName: cfg.OPENBAO_TRANSIT_KEY,
      auth:
        cfg.OPENBAO_AUTH === "token"
          ? { kind: "token", token: cfg.OPENBAO_TOKEN }
          : {
              kind: "kubernetes",
              mount: cfg.OPENBAO_K8S_MOUNT,
              role: cfg.OPENBAO_K8S_ROLE,
              tokenFile: cfg.OPENBAO_K8S_TOKEN_FILE,
            },
    }),
  );
}

const memo = new WeakMap<Config, KeyProvider>();
let override: KeyProvider | null = null;

export function keyProvider(): KeyProvider {
  if (override) return override;
  const cfg = config();
  let provider = memo.get(cfg);
  if (!provider) {
    provider = providerFor(cfg);
    memo.set(cfg, provider);
  }
  return provider;
}

/** Tests only: a provider that counts, fails, or stands in for OpenBao. */
export function setKeyProviderForTest(provider: KeyProvider | null): void {
  override = provider;
}

/**
 * THE REACHABILITY PROBE — what makes the "backend cannot reach OpenBao"
 * alert fire even when nobody is reading a DM. Once a minute, an
 * authenticated no-op; its result lands in `theta_dm_openbao_up` through the
 * client. A no-op for the local provider. The timer is unref'd: it never
 * keeps a process alive.
 */
export function startKeyProviderProbe(intervalMs = 60_000): () => void {
  if (config().DM_KEY_PROVIDER !== "openbao") return () => {};
  const tick = () => {
    keyProvider()
      .probe()
      .catch(() => {
        // Counted and gauged by the client; nothing to add here.
      });
  };
  tick();
  const timer = setInterval(tick, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
