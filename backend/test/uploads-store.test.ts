import { createServer, type Server } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { Readable } from "node:stream";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resetConfig } from "../src/config.ts";
import {
  isSafeKey,
  keyForUrl,
  originalKey,
  QUARANTINE_PREFIX,
  quarantineKey,
  resetUploadStore,
  RangeNotSatisfiable,
  sourceKey,
  stagingKey,
  uploadStore,
  urlForKey,
} from "../src/modules/uploads/store.ts";

/**
 * The storage drivers.
 *
 * STAGE IS NOT PRODUCTION, and this file is where that costs us. Stage runs
 * `enable_s3_uploads = false`; production runs SeaweedFS behind the S3 API with
 * path-style addressing and a CDN. This host has neither SeaweedFS nor
 * production credentials, so the s3 driver is exercised against an
 * IN-PROCESS S3-SHAPED SERVER that records exactly what the AWS SDK put on the
 * wire.
 *
 * WHAT THAT PROVES: the request the driver makes — path-style URL with the
 * bucket as the first path segment, the key after it, the body arriving as the
 * bytes we handed over and not as a chunked re-encoding, the round trip, the
 * range read, the delete, and the CDN URL we hand the browser.
 *
 * WHAT IT DOES NOT PROVE: that SeaweedFS accepts those requests. Nothing
 * reachable from this host can prove that, and the report says so rather than
 * claiming a verification that did not happen.
 */

// a minimal S3-shaped server

interface Recorded {
  method: string;
  url: string;
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
}

const objects = new Map<string, { body: Buffer; contentType: string | null }>();
const requests: Recorded[] = [];
const parts = new Map<string, Buffer[]>();
let server: Server;
let endpoint: string;

function startFakeS3(): Promise<void> {
  return new Promise((resolve) => {
    server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const body = Buffer.concat(chunks);
        requests.push({
          method: req.method!,
          url: req.url!,
          headers: req.headers,
          body,
        });

        // Path-style: /<bucket>/<key…>. Anything else is the driver getting
        // the addressing mode wrong, and the assertions below check for it.
        const path = decodeURIComponent((req.url ?? "").split("?")[0]!).replace(
          /^\//,
          "",
        );

        // Multipart, as lib-storage drives it for a body over one part:
        // initiate, a PUT per part, complete (or abort).
        const query = new URLSearchParams((req.url ?? "").split("?")[1] ?? "");
        if (req.method === "POST" && query.has("uploads")) {
          parts.set(path, []);
          res
            .writeHead(200)
            .end(`<InitiateMultipartUploadResult><Key>${path}</Key><UploadId>u1</UploadId></InitiateMultipartUploadResult>`);
          return;
        }
        if (req.method === "PUT" && query.has("partNumber")) {
          parts.get(path)![Number(query.get("partNumber")) - 1] = body;
          res.writeHead(200, { ETag: `"part-${query.get("partNumber")}"` }).end();
          return;
        }
        if (req.method === "POST" && query.has("uploadId")) {
          objects.set(path, { body: Buffer.concat(parts.get(path)!), contentType: null });
          res.writeHead(200).end(`<CompleteMultipartUploadResult><Key>${path}</Key><ETag>"whole"</ETag></CompleteMultipartUploadResult>`);
          return;
        }

        // CopyObject is refused the way production refuses it: Ceph RGW 19.2
        // answers 501 NotImplemented when the source is SSE-S3 encrypted, and
        // the uploads bucket encrypts every object by default.
        if (req.method === "PUT" && req.headers["x-amz-copy-source"]) {
          res
            .writeHead(501)
            .end("<Error><Code>NotImplemented</Code><BucketName>b</BucketName></Error>");
          return;
        }

        // ListObjectsV2, one level under a prefix (the quarantine sweep).
        if (req.method === "GET" && query.get("list-type") === "2") {
          const bucketPath = path.replace(/\/$/, "");
          const prefix = `${bucketPath}/${query.get("prefix") ?? ""}`;
          const keys = [...objects.keys()].filter(
            (k) => k.startsWith(prefix) && !k.slice(prefix.length).includes("/"),
          );
          const contents = keys
            .map(
              (k) =>
                `<Contents><Key>${k.slice(bucketPath.length + 1)}</Key>` +
                `<LastModified>2026-11-06T00:00:00.000Z</LastModified><Size>1</Size></Contents>`,
            )
            .join("");
          res
            .writeHead(200)
            .end(`<ListBucketResult><IsTruncated>false</IsTruncated>${contents}</ListBucketResult>`);
          return;
        }

        if (req.method === "PUT") {
          objects.set(path, {
            body,
            contentType: (req.headers["content-type"] as string) ?? null,
          });
          res.writeHead(200, { ETag: '"deadbeef"' }).end();
          return;
        }

        const found = objects.get(path);
        if (!found) {
          res.writeHead(404).end("<Error><Code>NoSuchKey</Code></Error>");
          return;
        }

        if (req.method === "HEAD") {
          res
            .writeHead(200, { "content-length": String(found.body.byteLength) })
            .end();
          return;
        }
        if (req.method === "DELETE") {
          objects.delete(path);
          res.writeHead(204).end();
          return;
        }

        const rangeHeader = req.headers.range as string | undefined;
        if (rangeHeader) {
          const [, s, e] = /bytes=(\d+)-(\d*)/.exec(rangeHeader)!;
          const start = Number(s);
          if (start >= found.body.byteLength) {
            res.writeHead(416).end("<Error><Code>InvalidRange</Code></Error>");
            return;
          }
          const end = e === "" ? found.body.byteLength - 1 : Number(e);
          const slice = found.body.subarray(start, end + 1);
          res
            .writeHead(206, {
              "content-length": String(slice.byteLength),
              "content-range": `bytes ${start}-${end}/${found.body.byteLength}`,
              ETag: '"deadbeef"',
              ...(found.contentType ? { "content-type": found.contentType } : {}),
            })
            .end(slice);
          return;
        }

        res
          .writeHead(200, {
            "content-length": String(found.body.byteLength),
            ETag: '"deadbeef"',
            ...(found.contentType ? { "content-type": found.contentType } : {}),
          })
          .end(found.body);
      });
    });
    server.listen(0, "127.0.0.1", () => {
      endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      resolve();
    });
  });
}

describe("keys and URLs", () => {
  it("addresses an original the way Discourse's tree does", () => {
    const sha1 = "a".repeat(40);
    expect(originalKey(sha1, "png")).toBe(`default/original/1X/${sha1}.png`);
    expect(urlForKey(originalKey(sha1, "png"))).toBe(
      `/uploads/default/original/1X/${sha1}.png`,
    );
    // The round trip is what makes a driver switch a config change and not a
    // data migration.
    expect(keyForUrl(urlForKey(originalKey(sha1, "png")))).toBe(
      originalKey(sha1, "png"),
    );
  });

  it("has no key for a url that is not ours", () => {
    // The six negative-id Discourse system uploads the ETL carried over.
    expect(keyForUrl("/images/d-logo-sketch.png")).toBeNull();
  });

  it("refuses every shape of key that could escape the root", () => {
    expect(isSafeKey("default/original/1X/abc.png")).toBe(true);
    for (const bad of [
      "",
      "/etc/passwd",
      "../../etc/passwd",
      "default/../../etc/passwd",
      "default/./x.png",
      "default\\x.png",
      "default/x\0.png",
      "a/".repeat(300),
    ]) {
      expect(isSafeKey(bad), bad).toBe(false);
    }
  });
});

describe("the local driver", () => {
  let root: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "theta-store-local-"));
    process.env.UPLOADS_DRIVER = "local";
    process.env.UPLOADS_LOCAL_ROOT = root;
    delete process.env.UPLOADS_PUBLIC_BASE_URL;
    resetConfig();
    resetUploadStore();
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("round-trips bytes at a key", async () => {
    const store = uploadStore();
    const bytes = Buffer.from("hej verden");
    await store.put("default/original/1X/x.txt", bytes, "text/plain");

    expect(await store.exists("default/original/1X/x.txt")).toBe(true);
    const object = await store.get("default/original/1X/x.txt");
    expect(object).not.toBeNull();
    expect(object!.size).toBe(bytes.byteLength);
    expect(await bufferOf(object!.body)).toEqual(bytes);

    // Really on disk, at the path the key names.
    expect(await readFile(join(root, "default/original/1X/x.txt"))).toEqual(bytes);

    await store.delete("default/original/1X/x.txt");
    expect(await store.exists("default/original/1X/x.txt")).toBe(false);
    expect(await store.get("default/original/1X/x.txt")).toBeNull();
  });

  it("serves a byte range", async () => {
    const store = uploadStore();
    await store.put("default/original/1X/r.bin", Buffer.from("0123456789"), null);
    const object = await store.get("default/original/1X/r.bin", { start: 2, end: 5 });
    expect(object!.range).toEqual({ start: 2, end: 5 });
    expect((await bufferOf(object!.body)).toString()).toBe("2345");
  });

  it("clamps a range that runs past the end", async () => {
    const store = uploadStore();
    await store.put("default/original/1X/c.bin", Buffer.from("abc"), null);
    const object = await store.get("default/original/1X/c.bin", {
      start: 1,
      end: 9999,
    });
    expect(object!.range).toEqual({ start: 1, end: 2 });
    expect((await bufferOf(object!.body)).toString()).toBe("bc");
  });

  it("says a range from the end is unsatisfiable, with the size", async () => {
    const store = uploadStore();
    await store.put("default/original/1X/e.bin", Buffer.from("abc"), null);
    await expect(
      store.get("default/original/1X/e.bin", { start: 3, end: Number.MAX_SAFE_INTEGER }),
    ).rejects.toEqual(new RangeNotSatisfiable(3));
  });

  it("throws rather than writing outside the root", async () => {
    const store = uploadStore();
    await expect(
      store.put("../escaped.txt", Buffer.from("x"), null),
    ).rejects.toThrow(/unsafe upload key/);
  });

  it("serves the bytes itself when no CDN base is configured", () => {
    // …so the media endpoint streams instead of redirecting.
    expect(uploadStore().publicUrl("default/original/1X/x.png")).toBeNull();
  });

  it("moves an object to a new key, and lists a flat prefix (OSO-1450)", async () => {
    const store = uploadStore();
    const from = quarantineKey("abc", "mov");
    await store.putStream(from, Readable.from([Buffer.from("video")]), "video/quicktime");
    expect((await store.list(QUARANTINE_PREFIX)).map((o) => o.key)).toEqual([from]);

    const to = stagingKey("f".repeat(40), "mov");
    await store.move(from, to);
    expect(await store.exists(from)).toBe(false);
    expect((await bufferOf((await store.get(to))!.body)).toString()).toBe("video");
    expect(await store.list(QUARANTINE_PREFIX)).toEqual([]);
    await expect(store.move(from, to)).rejects.toThrow();
  });
});

// CDN base

describe("UPLOADS_PUBLIC_BASE_URL", () => {
  beforeAll(() => {
    process.env.UPLOADS_DRIVER = "local";
    process.env.UPLOADS_PUBLIC_BASE_URL = "https://cdn.theta.dk/";
    resetConfig();
    resetUploadStore();
  });

  afterAll(() => {
    delete process.env.UPLOADS_PUBLIC_BASE_URL;
    resetConfig();
    resetUploadStore();
  });

  it("offers the CDN URL for a key, trailing slash and all", () => {
    // The REDIRECT TARGET, not the serialized URL: serialized URLs name the
    // row (`/theta/media/<id>`) so that they can be authorized, and this is
    // where a PUBLIC-tier request is sent once it has been.
    expect(uploadStore().publicUrl("default/original/1X/x.png")).toBe(
      "https://cdn.theta.dk/uploads/default/original/1X/x.png",
    );
  });
});

describe("the s3 driver", () => {
  const bucket = "theta-uploads";

  beforeAll(async () => {
    await startFakeS3();
    process.env.UPLOADS_DRIVER = "s3";
    process.env.UPLOADS_S3_BUCKET = bucket;
    process.env.UPLOADS_S3_ENDPOINT = endpoint;
    process.env.UPLOADS_S3_ACCESS_KEY_ID = "theta";
    process.env.UPLOADS_S3_SECRET_ACCESS_KEY = "theta-secret";
    process.env.UPLOADS_S3_FORCE_PATH_STYLE = "1";
    process.env.UPLOADS_PUBLIC_BASE_URL = "https://cdn.theta.dk";
    resetConfig();
    resetUploadStore();
  });

  afterAll(async () => {
    for (const key of [
      "UPLOADS_S3_BUCKET",
      "UPLOADS_S3_ENDPOINT",
      "UPLOADS_S3_ACCESS_KEY_ID",
      "UPLOADS_S3_SECRET_ACCESS_KEY",
      "UPLOADS_S3_FORCE_PATH_STYLE",
      "UPLOADS_PUBLIC_BASE_URL",
    ]) {
      delete process.env[key];
    }
    process.env.UPLOADS_DRIVER = "local";
    resetConfig();
    resetUploadStore();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  beforeEach(() => {
    requests.length = 0;
  });

  it("addresses the bucket PATH-STYLE, which is what SeaweedFS needs", async () => {
    const key = "default/original/1X/aaa.png";
    await uploadStore().put(key, Buffer.from("PNGDATA"), "image/png");

    const put = requests.find((r) => r.method === "PUT")!;
    expect(put).toBeDefined();
    // The bucket is a PATH SEGMENT, not a subdomain. `plugin.rb:21-26` patches
    // S3Helper to force exactly this; getting it wrong points every request at
    // a hostname that does not resolve.
    // The SDK appends `?x-id=PutObject`, which is metadata for its own
    // telemetry and not part of the addressing.
    expect(put.url.split("?")[0]).toBe(`/${bucket}/${key}`);
    expect(put.headers.host).toContain("127.0.0.1");
    expect(put.headers.authorization).toMatch(/^AWS4-HMAC-SHA256 /);
  });

  it("sends the bytes as-is, not re-encoded", async () => {
    const bytes = Buffer.from("de rå bytes, æøå", "utf8");
    await uploadStore().put("default/original/1X/raw.bin", bytes, null);
    const put = requests.find((r) => r.method === "PUT")!;
    /**
     * The bytes arrive exactly as handed over — no `aws-chunked` re-framing,
     * no trailing checksum block. Measured for this SDK version: a Buffer body
     * is never chunked, so this passes with or without the driver's
     * `requestChecksumCalculation` pin. It is here to catch a future SDK that
     * changes that, which is the failure mode where an image is stored with
     * chunk headers embedded in it and nobody notices until it will not render.
     */
    expect(put.body.equals(bytes)).toBe(true);
    expect(put.headers["content-encoding"]).not.toBe("aws-chunked");
    // The pin's own effect: no checksum headers for the server to mishandle.
    expect(put.headers["x-amz-sdk-checksum-algorithm"]).toBeUndefined();
  });

  it("round-trips through get, exists and delete", async () => {
    const store = uploadStore();
    const key = "default/original/1X/bbb.png";
    const bytes = Buffer.from("hello object store");
    await store.put(key, bytes, "image/png");

    expect(await store.exists(key)).toBe(true);
    const object = await store.get(key);
    expect(object!.contentType).toBe("image/png");
    expect(await bufferOf(object!.body)).toEqual(bytes);

    await store.delete(key);
    expect(await store.exists(key)).toBe(false);
    expect(await store.get(key)).toBeNull();
  });

  it("reads a byte range and reports the total size", async () => {
    const store = uploadStore();
    const key = "default/original/1X/ccc.bin";
    await store.put(key, Buffer.from("0123456789"), null);

    const object = await store.get(key, { start: 3, end: 6 });
    expect((await bufferOf(object!.body)).toString()).toBe("3456");
    expect(object!.range).toEqual({ start: 3, end: 6 });
    // The TOTAL, taken off Content-Range — not the length of the slice.
    expect(object!.size).toBe(10);
  });

  it("turns S3's InvalidRange into RangeNotSatisfiable with the size (THETA-APP-19)", async () => {
    const store = uploadStore();
    const key = "default/original/1X/ddd.bin";
    await store.put(key, Buffer.from("0123456789"), null);
    await expect(
      store.get(key, { start: 10, end: Number.MAX_SAFE_INTEGER }),
    ).rejects.toEqual(new RangeNotSatisfiable(10));
  });

  it("streams a body of unknown length up in parts, private", async () => {
    // Two parts and change: lib-storage cuts at 5 MB.
    const bytes = Buffer.alloc(11 * 1024 * 1024, "x");
    const key = "exports/1/1-abc.zip";
    await uploadStore().putStream(key, Readable.from([bytes.subarray(0, 3), bytes.subarray(3)]), "application/zip");

    expect(requests.filter((r) => r.method === "PUT").length).toBe(3);
    const initiate = requests.find((r) => r.method === "POST" && r.url.includes("uploads"))!;
    expect(initiate.url.split("?")[0]).toBe(`/${bucket}/${key}`);
    expect(initiate.headers["cache-control"]).toBe("private, no-store");
    expect(initiate.headers["content-type"]).toBe("application/zip");
    expect(objects.get(`${bucket}/${key}`)!.body.equals(bytes)).toBe(true);
  });

  it("moves an object without CopyObject, which RGW refuses on an encrypted bucket", async () => {
    const store = uploadStore();
    const from = quarantineKey("s3move", "mov");
    await store.put(from, Buffer.from("member video"), "video/quicktime");
    requests.length = 0;

    await store.move(from, sourceKey(42));

    expect(requests.some((r) => r.headers["x-amz-copy-source"])).toBe(false);
    const moved = objects.get(`${bucket}/${sourceKey(42)}`)!;
    expect(moved.body.toString()).toBe("member video");
    expect(moved.contentType).toBe("video/quicktime");
    expect(objects.has(`${bucket}/${from}`)).toBe(false);
  });

  it("refuses to move a key that is not there, and writes nothing", async () => {
    const store = uploadStore();
    requests.length = 0;
    await expect(store.move(quarantineKey("gone", "mov"), sourceKey(43))).rejects.toThrow();
    expect(objects.has(`${bucket}/${sourceKey(43)}`)).toBe(false);
  });

  it("lists the objects directly under a prefix, with their age", async () => {
    const store = uploadStore();
    await store.put(quarantineKey("one", "mp4"), Buffer.from("1"), null);
    await store.put(`${QUARANTINE_PREFIX}deeper/two.mp4`, Buffer.from("2"), null);
    const listed = await store.list(QUARANTINE_PREFIX);
    expect(listed.map((o) => o.key)).toEqual([quarantineKey("one", "mp4")]);
    expect(listed[0]!.modifiedAt.toISOString()).toBe("2026-11-06T00:00:00.000Z");
  });

  it("stores the transcode's MP4 immutable, like a put", async () => {
    await uploadStore().putStream(
      "default/original/1X/abc.mp4",
      Readable.from([Buffer.from("mp4")]),
      "video/mp4",
      { immutable: true },
    );
    const put = requests.find((r) => r.method === "PUT")!;
    expect(put.headers["cache-control"]).toBe("public, max-age=31536000, immutable");
  });

  it("answers null for a key that is not there, rather than throwing", async () => {
    expect(await uploadStore().get("default/original/1X/missing.png")).toBeNull();
    expect(await uploadStore().exists("default/original/1X/missing.png")).toBe(false);
  });

  it("hands the browser the CDN URL, with the bucket in the path", () => {
    // This is the swap `FileStore::S3Store#url_for` is patched to make in
    // plugin.rb:40-47: a presigned URL would name the internal filer hostname,
    // which no browser can reach.
    expect(uploadStore().publicUrl("default/original/1X/x.png")).toBe(
      `https://cdn.theta.dk/${bucket}/default/original/1X/x.png`,
    );
  });
});

describe("configuration", () => {
  afterAll(() => {
    process.env.UPLOADS_DRIVER = "local";
    resetConfig();
    resetUploadStore();
  });

  it("refuses to boot with a half-configured s3 driver", () => {
    process.env.UPLOADS_DRIVER = "s3";
    delete process.env.UPLOADS_S3_BUCKET;
    delete process.env.UPLOADS_S3_ENDPOINT;
    delete process.env.UPLOADS_S3_ACCESS_KEY_ID;
    delete process.env.UPLOADS_S3_SECRET_ACCESS_KEY;
    resetConfig();
    resetUploadStore();

    // A missing credential must be a boot failure, not a 500 on the first
    // photo a member tries to post. `config()` is what throws, and
    // `uploadStore()` is the smallest thing that reads it.
    expect(() => uploadStore()).toThrow(/UPLOADS_S3_BUCKET/);
  });
});

async function bufferOf(stream: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}
