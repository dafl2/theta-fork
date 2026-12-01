/**
 * The native TUS client (src/dm/video.ts#tusUpload) against a scripted server
 * (OSO-1450): the happy path is still POST + one PATCH (what Bunny has always
 * seen), a dropped PATCH resumes from the server's offset with only the rest,
 * drops that make progress do not use up the retries, and drops that make
 * none do. expo-file-system is stubbed in memory. Plain asserts; run from
 * mobile/:
 *
 *   node scripts/check-tus.cjs
 */
const path = require("path");
const fs = require("fs");
const os = require("os");
const assert = require("assert");
const Module = require("module");
const ts = require(path.resolve("node_modules/typescript"));

const out = fs.mkdtempSync(path.join(os.tmpdir(), "check-tus-"));
const js = ts.transpileModule(fs.readFileSync("src/dm/video.ts", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
fs.writeFileSync(path.join(out, "video.js"), js);

/* an in-memory disk, and expo-file-system over it */
const disk = new Map();
class Handle {
  constructor(uri) { this.uri = uri; this.offset = 0; }
  readBytes(n) { const b = disk.get(this.uri).subarray(this.offset, this.offset + n); this.offset += b.length; return new Uint8Array(b); }
  writeBytes(b) { disk.set(this.uri, Buffer.concat([disk.get(this.uri), Buffer.from(b)])); }
  close() {}
}
class File {
  constructor(a, b) { this.uri = b ? `${a.uri}/${b}` : a; }
  get size() { return disk.get(this.uri)?.length ?? 0; }
  create() { disk.set(this.uri, Buffer.alloc(0)); }
  open() { return new Handle(this.uri); }
  delete() { disk.delete(this.uri); }
}

/* the server: what it holds, and a script of PATCHes to cut short */
let server;
function reset(size, cuts = []) {
  server = { size, held: 0, creates: 0, heads: 0, patches: [], cuts: [...cuts], headStatus: 200 };
}
class UploadTask {
  constructor(file, url, opts) { this.file = file; this.url = url; this.opts = opts; }
  async uploadAsync() {
    const from = Number(this.opts.headers["Upload-Offset"]);
    const body = disk.get(this.file.uri);
    server.patches.push({ from, bytes: body.length, file: this.file.uri });
    if (from !== server.held) return { status: 409, headers: {}, body: "" };
    const cut = server.cuts.shift();
    if (cut !== undefined) {
      // The line drops after `cut` more bytes; the server keeps them.
      server.held += cut;
      throw new Error("network connection was lost");
    }
    server.held += body.length;
    this.opts.onProgress?.({ bytesSent: body.length, totalBytes: body.length });
    return { status: 204, headers: { "Upload-Offset": String(server.held) }, body: "" };
  }
}

const stubs = {
  "expo-file-system": { File, FileMode: { ReadOnly: "r", WriteOnly: "w" }, Paths: { cache: { uri: "cache" } }, UploadTask, UploadType: { BINARY_CONTENT: 0 } },
  "@noble/hashes/legacy.js": { sha1: {} },
};
const load = Module._load;
Module._load = function (request, ...rest) {
  return request in stubs ? stubs[request] : load.call(this, request, ...rest);
};

const headers = (h) => ({ get: (n) => h[n.toLowerCase()] ?? null });
global.fetch = async (url, init) => {
  if (init.method === "POST") {
    server.creates += 1;
    server.held = 0;
    return { status: 201, headers: headers({ location: "/api/v1/uploads/tus/7" }) };
  }
  if (init.method === "HEAD") {
    server.heads += 1;
    return { status: server.headStatus, headers: headers({ "upload-offset": String(server.held) }) };
  }
  throw new Error(`unexpected ${init.method}`);
};
// The client waits a second or more between attempts; not here.
global.setTimeout = (fn) => setImmediate(fn);

const { tusUpload } = require(path.join(out, "video.js"));
const ticket = { endpoint: "https://app.theta.dk/api/v1/uploads/tus", expires: Date.now() / 1000 + 3600, headers: { "X-Theta-Upload-Token": "t" } };
const SIZE = 10 * 1024 * 1024;
disk.set("clip.mov", Buffer.alloc(SIZE, 7));
const send = (attempts) => tusUpload("clip.mov", { filename: "clip.mov", type: "video/quicktime", size: SIZE }, ticket, attempts ? { attempts } : {});

(async () => {
  // The happy path is unchanged: POST, then one PATCH of the original file from 0. No HEAD.
  reset(SIZE);
  await send();
  assert.deepStrictEqual([server.creates, server.heads, server.patches.length], [1, 0, 1]);
  assert.deepStrictEqual(server.patches[0], { from: 0, bytes: SIZE, file: "clip.mov" });

  // A drop: HEAD, then only the rest, from a temporary copy that is deleted after.
  reset(SIZE, [4_000_000]);
  await send();
  assert.strictEqual(server.held, SIZE);
  assert.strictEqual(server.creates, 1);
  assert.strictEqual(server.heads, 1);
  assert.deepStrictEqual(server.patches.map((p) => [p.from, p.bytes]), [[0, SIZE], [4_000_000, SIZE - 4_000_000]]);
  assert.ok(!disk.has(server.patches[1].file), "the remainder copy is deleted");

  // Five drops that each move something: more than `attempts`, and still it finishes.
  reset(SIZE, [1_000_000, 1_000_000, 1_000_000, 1_000_000, 1_000_000]);
  await send(3);
  assert.strictEqual(server.held, SIZE);

  // Drops that move nothing give up after `attempts`.
  reset(SIZE, [0, 0, 0, 0]);
  await assert.rejects(send(3), /connection was lost/);
  assert.strictEqual(server.patches.length, 3);

  // A server that cannot say how much it holds gets a fresh create, as before.
  reset(SIZE, [2_000_000]);
  server.headStatus = 404;
  await send();
  assert.strictEqual(server.creates, 2);
  assert.deepStrictEqual(server.patches.at(-1), { from: 0, bytes: SIZE, file: "clip.mov" });

  console.log("tus: all assertions passed");
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
