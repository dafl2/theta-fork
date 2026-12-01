import { once } from "node:events";
import { mkdtemp, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { DmKeysUnavailableError } from "../src/crypto/dm/errors.ts";
import { dmMetrics, resetDmMetrics } from "../src/crypto/dm/metrics.ts";
import { openBaoClient, OpenBaoRefused } from "../src/crypto/dm/openbao.ts";

async function readJson(req: IncomingMessage): Promise<unknown> {
  let text = "";
  for await (const chunk of req) text += chunk;
  return text === "" ? null : JSON.parse(text);
}

describe("OpenBao client — Kubernetes login and token handling (stub server)", () => {
  let server: Server;
  let addr: string;
  let tokenFile: string;
  const seen: { path: string; token: string | undefined; body: unknown }[] = [];
  let issued = 0;
  let refuseNextDatakey = false;
  /** How the stub answers: `html` a proxy's error page, `truncated` a cut-off JSON body, `forbidden` a 403 every time. */
  let datakeyMode: "ok" | "html" | "truncated" | "forbidden" = "ok";
  let loginMode: "ok" | "noAuth" = "ok";
  /** A decrypt answer: `missing` 200 without batch_results, `count` one result short, `short` a 16-byte first plaintext, `refused` a 400 without results. */
  let decryptMode: "ok" | "missing" | "count" | "short" | "refused" = "ok";

  beforeAll(async () => {
    tokenFile = join(await mkdtemp(join(tmpdir(), "theta-bao-")), "token");
    await writeFile(tokenFile, "sa-jwt-1\n");
    server = createServer(async (req, res) => {
      const body = await readJson(req);
      seen.push({ path: req.url ?? "", token: req.headers["x-vault-token"] as string | undefined, body });
      const reply = (status: number, json: unknown) =>
        res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(json));
      if (req.url === "/v1/auth/k8s-backend/login") {
        issued += 1;
        // A slow login, so concurrent callers really do overlap.
        await new Promise((resolve) => setTimeout(resolve, 20));
        if (loginMode === "noAuth") return reply(200, { warnings: ["no auth here"] });
        return reply(200, { auth: { client_token: `t${issued}`, lease_duration: 3600, renewable: true } });
      }
      if (req.url === "/v1/transit-dm/datakey/plaintext/theta-dm" && datakeyMode !== "ok") {
        if (datakeyMode === "forbidden") return reply(403, { errors: ["permission denied"] });
        res.writeHead(200, { "content-type": datakeyMode === "html" ? "text/html" : "application/json" });
        return res.end(datakeyMode === "html" ? "<html>secret-proxy-page</html>" : '{"data":{"plaintext":"secret-trunc');
      }
      if (req.url === "/v1/transit-dm/datakey/plaintext/theta-dm") {
        if (refuseNextDatakey) {
          refuseNextDatakey = false;
          return reply(403, { errors: ["permission denied"] });
        }
        return reply(200, {
          data: { plaintext: Buffer.alloc(32, 9).toString("base64"), ciphertext: "vault:v1:stub" },
        });
      }
      if (req.url === "/v1/transit-dm/decrypt/theta-dm") {
        const input = (body as { batch_input: unknown[] }).batch_input;
        if (decryptMode === "missing") return reply(200, { data: {} });
        if (decryptMode === "refused") return reply(400, { errors: ["encryption key not found"] });
        const results = input.map((_, i) => ({
          plaintext: Buffer.alloc(decryptMode === "short" && i === 0 ? 16 : 32, 7).toString("base64"),
        }));
        return reply(200, { data: { batch_results: decryptMode === "count" ? results.slice(1) : results } });
      }
      reply(404, { errors: [] });
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    addr = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
  });

  afterAll(async () => {
    server.close();
    await once(server, "close");
  });

  afterEach(async () => {
    seen.length = 0;
    issued = 0;
    datakeyMode = "ok";
    loginMode = "ok";
    decryptMode = "ok";
    resetDmMetrics();
    await writeFile(tokenFile, "sa-jwt-1\n");
  });

  const client = (now: () => number = Date.now) =>
    openBaoClient({
      addr,
      transitMount: "transit-dm",
      keyName: "theta-dm",
      auth: { kind: "kubernetes", mount: "k8s-backend", role: "theta-backend", tokenFile },
      now,
    });

  it("logs in with the ServiceAccount token and reuses the OpenBao token", async () => {
    const bao = client();
    const first = await bao.datakey();
    await bao.datakey();
    expect(first).toEqual({ plaintext: Buffer.alloc(32, 9), ciphertext: "vault:v1:stub" });
    expect(seen.filter((s) => s.path.endsWith("/login"))).toEqual([
      { path: "/v1/auth/k8s-backend/login", token: undefined, body: { role: "theta-backend", jwt: "sa-jwt-1" } },
    ]);
    expect(seen.filter((s) => s.path.includes("datakey")).map((s) => s.token)).toEqual(["t1", "t1"]);
    expect(dmMetrics.openbaoUp).toBe(1);
  });

  it("logs in again inside the last minute of the lease, re-reading the rotated SA token", async () => {
    let now = 0;
    const bao = client(() => now);
    await bao.datakey();
    await writeFile(tokenFile, "sa-jwt-2\n"); // the kubelet rotates the projected token
    now = 3_600_000 - 59_000;
    await bao.datakey();
    expect(issued).toBe(2);
    expect(seen.filter((s) => s.path.endsWith("/login")).map((s) => s.body)).toEqual([
      { role: "theta-backend", jwt: "sa-jwt-1" },
      { role: "theta-backend", jwt: "sa-jwt-2" },
    ]);
    expect(seen.filter((s) => s.path.includes("datakey")).map((s) => s.token)).toEqual(["t1", "t2"]);
  });

  it("logs in once more after a 403 (a revoked token) and succeeds", async () => {
    const bao = client();
    await bao.datakey();
    refuseNextDatakey = true;
    await expect(bao.datakey()).resolves.toMatchObject({ ciphertext: "vault:v1:stub" });
    expect(issued).toBe(2);
  });

  it("shares one login between concurrent calls that find no token", async () => {
    const bao = client();
    await Promise.all([bao.datakey(), bao.datakey(), bao.datakey()]);
    expect(issued).toBe(1);
    expect(seen.filter((s) => s.path.includes("datakey")).map((s) => s.token)).toEqual(["t1", "t1", "t1"]);
  });

  it.each([
    ["a proxy's HTML page", "html"],
    ["a truncated JSON body", "truncated"],
  ] as const)("turns %s into DmKeysUnavailableError without quoting it, and drops the gauge", async (_label, mode) => {
    const bao = client();
    await bao.datakey(); // the gauge is 1 now
    expect(dmMetrics.openbaoUp).toBe(1);
    datakeyMode = mode;
    const err = await bao.datakey().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DmKeysUnavailableError);
    expect(String((err as Error).message)).not.toContain("secret");
    expect((err as Error).cause).toBeUndefined();
    expect(dmMetrics.openbaoUp).toBe(0);
    expect(dmMetrics.openbaoErrors).toBe(1);
  });

  it("unwraps a batch of 32-byte keys", async () => {
    await expect(client().decrypt(["vault:v1:a", "vault:v1:b"])).resolves.toEqual([
      Buffer.alloc(32, 7),
      Buffer.alloc(32, 7),
    ]);
    expect(dmMetrics.openbaoUp).toBe(1);
  });

  it.each([
    ["without batch_results", "missing"],
    ["with the wrong number of results", "count"],
  ] as const)("turns a 200 decrypt answer %s into DmKeysUnavailableError, gauge 0", async (_label, mode) => {
    decryptMode = mode;
    const err = await client().decrypt(["vault:v1:a", "vault:v1:b"]).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DmKeysUnavailableError);
    expect(err).not.toBeInstanceOf(OpenBaoRefused);
    expect(dmMetrics.openbaoUp).toBe(0);
  });

  it("unwraps a plaintext that is not a 32-byte key to null, and only that entry", async () => {
    decryptMode = "short";
    await expect(client().decrypt(["vault:v1:a", "vault:v1:b"])).resolves.toEqual([null, Buffer.alloc(32, 7)]);
    expect(dmMetrics.openbaoUp).toBe(1);
  });

  it("keeps a 400 decrypt answer without batch_results a refusal", async () => {
    decryptMode = "refused";
    const err = await client().decrypt(["vault:v1:a"]).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(OpenBaoRefused);
    expect((err as OpenBaoRefused).status).toBe(400);
    expect(dmMetrics.openbaoUp).toBe(0);
  });

  it("asks nothing for an empty batch and leaves the gauge alone", async () => {
    const bao = client();
    await expect(bao.decrypt([])).resolves.toEqual([]);
    await expect(bao.rewrap([])).resolves.toEqual([]);
    expect(seen).toEqual([]);
    expect(dmMetrics.openbaoUp).toBeNull();
    expect(dmMetrics.openbaoErrors).toBe(0);
  });

  it("turns a 200 login without `auth` into DmKeysUnavailableError, gauge 0", async () => {
    loginMode = "noAuth";
    await expect(client().datakey()).rejects.toBeInstanceOf(DmKeysUnavailableError);
    expect(dmMetrics.openbaoUp).toBe(0);
  });

  it("leaves the gauge at 0 after a 403 that survives the re-login", async () => {
    const bao = client();
    await bao.datakey();
    datakeyMode = "forbidden";
    await expect(bao.datakey()).rejects.toBeInstanceOf(OpenBaoRefused);
    expect(issued).toBe(2); // the one re-login a 403 earns
    expect(dmMetrics.openbaoUp).toBe(0);
    expect(dmMetrics.openbaoErrors).toBe(1);
  });

  it("turns an unreachable OpenBao into DmKeysUnavailableError, and counts it", async () => {
    const bao = openBaoClient({
      addr: "http://127.0.0.1:1",
      transitMount: "transit-dm",
      keyName: "theta-dm",
      auth: { kind: "token", token: "x" },
      timeoutMs: 1_000,
    });
    await expect(bao.datakey()).rejects.toBeInstanceOf(DmKeysUnavailableError);
    expect(dmMetrics.openbaoErrors).toBe(1);
    expect(dmMetrics.openbaoUp).toBe(0);
  });
});

/**
 * AGAINST A REAL OPENBAO DEV SERVER (DM spec §5, "also in CI"). Skipped when
 * OPENBAO_TEST_ADDR is unset. Locally:
 *   docker run -d --rm --name theta-openbao-test -p 8200:8200 \
 *     quay.io/openbao/openbao:2.6.3 server -dev -dev-root-token-id=root \
 *     -dev-listen-address=0.0.0.0:8200
 *   OPENBAO_TEST_ADDR=http://127.0.0.1:8200 pnpm exec vitest run test/dm-openbao.test.ts
 *
 * The two policies are copies of theta-kube-setup openbao/policies/
 * theta-backend.hcl and theta-dm-rotate.hcl (infra Task I1). Keep them equal.
 */
const BAO = process.env.OPENBAO_TEST_ADDR;
const ROOT = process.env.OPENBAO_TEST_ROOT_TOKEN ?? "root";
const BACKEND_POLICY =
  'path "transit-dm/datakey/plaintext/theta-dm" { capabilities = ["update"] }\n' +
  'path "transit-dm/decrypt/theta-dm" { capabilities = ["update"] }\n';
const ROTATE_POLICY = 'path "transit-dm/rewrap/theta-dm" { capabilities = ["update"] }\n';

describe.skipIf(!BAO)("OpenBao client against a real OpenBao dev server", () => {
  async function asRoot(method: string, path: string, body?: unknown) {
    const res = await fetch(`${BAO}/v1/${path}`, {
      method,
      headers: { "X-Vault-Token": ROOT, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await res.text();
    return { status: res.status, json: text === "" ? null : (JSON.parse(text) as Record<string, any>) };
  }
  async function tokenWith(policy: string): Promise<string> {
    const created = await asRoot("POST", "auth/token/create", { policies: [policy], ttl: "1h" });
    return created.json!.auth.client_token as string;
  }

  let backend: ReturnType<typeof openBaoClient>;
  let rotator: ReturnType<typeof openBaoClient>;

  beforeAll(async () => {
    const mount = await asRoot("POST", "sys/mounts/transit-dm", { type: "transit" });
    expect([204, 400]).toContain(mount.status); // 400: mounted by an earlier run
    await asRoot("POST", "transit-dm/keys/theta-dm", { type: "aes256-gcm96" });
    await asRoot("PUT", "sys/policies/acl/theta-backend", { policy: BACKEND_POLICY });
    await asRoot("PUT", "sys/policies/acl/theta-dm-rotate", { policy: ROTATE_POLICY });
    const common = { addr: BAO!, transitMount: "transit-dm", keyName: "theta-dm" };
    backend = openBaoClient({ ...common, auth: { kind: "token", token: await tokenWith("theta-backend") } });
    rotator = openBaoClient({ ...common, auth: { kind: "token", token: await tokenWith("theta-dm-rotate") } });
  });

  it("creates a data key and unwraps a batch, failing only the bad entry", async () => {
    const a = await backend.datakey();
    const b = await backend.datakey();
    expect(a.plaintext).toHaveLength(32);
    const tail = a.ciphertext.slice(-4);
    const tampered = a.ciphertext.slice(0, -4) + (tail === "AAAA" ? "BBBB" : "AAAA");
    const out = await backend.decrypt([a.ciphertext, tampered, b.ciphertext]);
    expect(out[0]).toEqual(a.plaintext);
    expect(out[1]).toBeNull();
    expect(out[2]).toEqual(b.plaintext);
  });

  it("rotates the key and rewraps without changing the data key", async () => {
    const a = await backend.datakey();
    const rotated = await asRoot("POST", "transit-dm/keys/theta-dm/rotate");
    expect(rotated.status).toBeLessThan(300);
    const [rewrapped] = await rotator.rewrap([a.ciphertext]);
    expect(rewrapped).not.toBe(a.ciphertext);
    const version = (w: string) => Number(/^[a-z]+:v(\d+):/.exec(w)?.[1]);
    expect(version(rewrapped!)).toBeGreaterThan(version(a.ciphertext));
    expect((await backend.decrypt([rewrapped!]))[0]).toEqual(a.plaintext);
  });

  it("is refused (403) on a path outside its policy", async () => {
    const a = await backend.datakey();
    await expect(backend.rewrap([a.ciphertext])).rejects.toMatchObject({ name: "OpenBaoRefused", status: 403 });
    await expect(backend.rewrap([a.ciphertext])).rejects.toBeInstanceOf(OpenBaoRefused);
  });
});
