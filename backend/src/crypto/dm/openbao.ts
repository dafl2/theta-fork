import { readFile } from "node:fs/promises";
import { DmKeysUnavailableError } from "./errors.ts";
import { dmMetrics } from "./metrics.ts";

/**
 * THE OPENBAO CLIENT FOR DM KEYS (DM spec §1 "Access", §3).
 *
 * Four operations and nothing else — the `theta-backend` policy allows only
 * `transit-dm/datakey/plaintext/theta-dm` and `transit-dm/decrypt/theta-dm`,
 * and the rotation job's `theta-dm-rotate` only `transit-dm/rewrap/theta-dm`.
 * The key has a mount of its own: RGW's SSE-S3 uses `transit/`, and its
 * policy may decrypt anything there.
 *
 * AUTH: Kubernetes auth on mount `k8s-backend`. The pod's projected
 * ServiceAccount token is read from `tokenFile` ON EVERY LOGIN, because the
 * kubelet rotates it. The OpenBao token is kept until one minute before its
 * lease ends and then replaced by a fresh login — renewal by re-login, which
 * needs no `auth/token/renew-self` capability and survives a restarted
 * OpenBao. A 403 re-logs in ONCE (a revoked token) before it is final.
 * `{ kind: "token" }` is for the dev-server test and local development only;
 * config.ts refuses it in production.
 *
 * TLS: OpenBao is verified against `theta-ca` through NODE_EXTRA_CA_CERTS,
 * which Node's fetch honours — no custom agent here.
 *
 * FAILURE: no answer, a timeout, a 5xx (sealed, standby trouble) or an
 * answer that is not what the API promises (a proxy's HTML page, a truncated
 * body, a login without `auth`) is `DmKeysUnavailableError`; a deliberate
 * refusal (403, 400) is `OpenBaoRefused`, which `kek.ts` turns into the same
 * 503 for a request and the rotation job reports as it is. Neither carries a
 * body, a key or a token — paths and statuses only. `theta_dm_openbao_up` is
 * 1 only after an operation that succeeded end to end, and 0 after any that
 * did not.
 *
 * ONE LOGIN AT A TIME: concurrent calls that find the token expired share
 * the login already under way.
 */
export type OpenBaoAuth =
  | { kind: "kubernetes"; mount: string; role: string; tokenFile: string }
  | { kind: "token"; token: string };

export interface OpenBaoOptions {
  addr: string;
  transitMount: string;
  keyName: string;
  auth: OpenBaoAuth;
  fetch?: typeof fetch;
  now?: () => number;
  timeoutMs?: number;
}

export class OpenBaoRefused extends Error {
  readonly status: number;

  constructor(status: number, path: string) {
    super(`OpenBao refused ${path} (${status})`);
    this.name = "OpenBaoRefused";
    this.status = status;
  }
}

export interface OpenBaoClient {
  datakey(): Promise<{ plaintext: Buffer; ciphertext: string }>;
  /** One call for the whole batch; `null` for an entry OpenBao could not decrypt. */
  decrypt(ciphertexts: readonly string[]): Promise<(Buffer | null)[]>;
  rewrap(ciphertexts: readonly string[]): Promise<string[]>;
  /** An authenticated no-op (`auth/token/lookup-self`), for the reachability gauge. */
  probe(): Promise<void>;
}

const RENEW_MARGIN_MS = 60_000;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

export function openBaoClient(opts: OpenBaoOptions): OpenBaoClient {
  const doFetch = opts.fetch ?? fetch;
  const now = opts.now ?? Date.now;
  const base = opts.addr.replace(/\/+$/, "");
  let token: string | null = opts.auth.kind === "token" ? opts.auth.token : null;
  let expiresAt = opts.auth.kind === "token" ? Number.POSITIVE_INFINITY : 0;

  let pendingLogin: Promise<string> | null = null;

  function unreachable(reason: string, cause?: unknown): never {
    throw new DmKeysUnavailableError(reason, { cause });
  }

  /** An answer that does not have the shape the API promises. The body is never quoted. */
  function unusable(path: string): never {
    throw new DmKeysUnavailableError(`OpenBao's answer to ${path} was not usable`);
  }

  /**
   * EVERY PUBLIC OPERATION GOES THROUGH HERE: it is what sets the gauge and
   * counts the error, once per operation, and what turns anything unforeseen
   * (a TypeError on a missing field) into DmKeysUnavailableError — by name
   * only, since a parser's message can quote the body.
   */
  async function operation<T>(what: string, fn: () => Promise<T>): Promise<T> {
    try {
      const out = await fn();
      dmMetrics.openbaoUp = 1;
      return out;
    } catch (err) {
      dmMetrics.openbaoErrors += 1;
      dmMetrics.openbaoUp = 0;
      if (err instanceof DmKeysUnavailableError || err instanceof OpenBaoRefused) throw err;
      throw new DmKeysUnavailableError(`${what}: ${err instanceof Error ? err.name : "error"}`);
    }
  }

  async function call(
    method: "GET" | "POST",
    path: string,
    bearer: string | null,
    body?: unknown,
  ): Promise<{ status: number; json: Json }> {
    let res: Response;
    try {
      res = await doFetch(`${base}/v1/${path}`, {
        method,
        headers: {
          "content-type": "application/json",
          ...(bearer ? { "X-Vault-Token": bearer } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(opts.timeoutMs ?? 5_000),
      });
    } catch (err) {
      unreachable(`OpenBao did not answer ${path}`, err);
    }
    if (res.status >= 500) unreachable(`OpenBao answered ${res.status} to ${path}`);
    let text: string;
    try {
      text = await res.text();
    } catch (err) {
      unreachable(`OpenBao's answer to ${path} was cut off`, err);
    }
    if (text === "") return { status: res.status, json: null };
    try {
      return { status: res.status, json: JSON.parse(text) };
    } catch {
      unusable(path);
    }
  }

  function refused(status: number, path: string): never {
    throw new OpenBaoRefused(status, path);
  }

  async function login(): Promise<string> {
    if (opts.auth.kind === "token") return opts.auth.token;
    const path = `auth/${opts.auth.mount}/login`;
    let jwt: string;
    try {
      jwt = (await readFile(opts.auth.tokenFile, "utf8")).trim();
    } catch (err) {
      unreachable("cannot read the ServiceAccount token file", err);
    }
    const { status, json } = await call("POST", path, null, { role: opts.auth.role, jwt });
    if (status !== 200) refused(status, path);
    const clientToken = json?.auth?.client_token;
    const lease = Number(json?.auth?.lease_duration);
    if (typeof clientToken !== "string" || clientToken === "" || !Number.isFinite(lease)) unusable(path);
    token = clientToken;
    expiresAt = now() + lease * 1000;
    return token;
  }

  async function currentToken(): Promise<string> {
    if (token !== null && now() < expiresAt - RENEW_MARGIN_MS) return token;
    pendingLogin ??= login().finally(() => {
      pendingLogin = null;
    });
    return pendingLogin;
  }

  async function authed(
    method: "GET" | "POST",
    path: string,
    body?: unknown,
    accept: readonly number[] = [200, 204],
  ): Promise<{ status: number; json: Json }> {
    for (let attempt = 0; ; attempt += 1) {
      const answer = await call(method, path, await currentToken(), body);
      if (accept.includes(answer.status)) return answer;
      if (answer.status === 403 && opts.auth.kind === "kubernetes" && attempt === 0) {
        token = null;
        continue;
      }
      refused(answer.status, path);
    }
  }

  const transit = (op: string) => `${opts.transitMount}/${op}/${opts.keyName}`;

  return {
    datakey: () =>
      operation("datakey", async () => {
        const path = transit("datakey/plaintext");
        const { json } = await authed("POST", path, {});
        const plaintext = json?.data?.plaintext;
        const ciphertext = json?.data?.ciphertext;
        if (typeof plaintext !== "string" || typeof ciphertext !== "string") unusable(path);
        const key = Buffer.from(plaintext, "base64");
        if (key.length !== 32) unusable(path);
        return { plaintext: key, ciphertext };
      }),

    // An empty batch returns BEFORE `operation()`: nothing was asked, so the
    // gauge must not claim OpenBao answered.
    decrypt: async (ciphertexts) => {
      if (ciphertexts.length === 0) return [];
      return operation("decrypt", async () => {
        const path = transit("decrypt");
        // A bad entry must not fail the page: with partial_failure_response_code
        // the good ones come back 200 with a per-item `error` beside them. When
        // EVERY entry fails OpenBao still answers 400 — with the results.
        // A 400 WITHOUT them is a refusal of the whole call (an unknown key,
        // a policy error) and stays one.
        const { status, json } = await authed(
          "POST",
          path,
          { batch_input: ciphertexts.map((ciphertext) => ({ ciphertext })), partial_failure_response_code: 200 },
          [200, 400],
        );
        const results = json?.data?.batch_results as { plaintext?: string; error?: string }[] | undefined;
        if (!Array.isArray(results) || results.length !== ciphertexts.length) {
          if (status === 400) refused(400, path);
          unusable(path);
        }
        return results.map((r) => {
          if (r?.error || !r?.plaintext) return null;
          const key = Buffer.from(r.plaintext, "base64");
          if (key.length === 32) return key;
          key.fill(0);
          return null;
        });
      });
    },

    rewrap: async (ciphertexts) => {
      if (ciphertexts.length === 0) return [];
      return operation("rewrap", async () => {
        const path = transit("rewrap");
        const { json } = await authed("POST", path, {
          batch_input: ciphertexts.map((ciphertext) => ({ ciphertext })),
        });
        const results = json?.data?.batch_results as { ciphertext?: string; error?: string }[] | undefined;
        if (!Array.isArray(results) || results.length !== ciphertexts.length) unusable(path);
        return results.map((r, i) => {
          if (r?.error || typeof r?.ciphertext !== "string" || r.ciphertext === "") refused(400, `${path}[${i}]`);
          return r.ciphertext;
        });
      });
    },

    probe: () =>
      operation("probe", async () => {
        await authed("GET", "auth/token/lookup-self");
      }),
  };
}
