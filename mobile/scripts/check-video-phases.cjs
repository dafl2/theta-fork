/**
 * A video's way up (src/dm/transport.ts through src/dm/api.ts, OSO-1473): the
 * phone converts an HDR clip to SDR only for a server that does not tone-map
 * itself (Bunny, or a `/meta` that did not answer), and every upload reports
 * its phase (Konverterer, Forbereder, Uploader) with a fraction that never
 * goes back. The native module, the hash, TUS and the network are stubbed.
 * Plain asserts; run from mobile/:
 *
 *   node scripts/check-video-phases.cjs
 */
const path = require("path");
const fs = require("fs");
const os = require("os");
const assert = require("assert");
const Module = require("module");
const ts = require(path.resolve("node_modules/typescript"));

const out = fs.mkdtempSync(path.join(os.tmpdir(), "check-video-phases-"));
process.on("exit", () => fs.rmSync(out, { recursive: true, force: true }));
for (const f of ["transport", "api"]) {
  const js = ts.transpileModule(fs.readFileSync(`src/dm/${f}.ts`, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  fs.writeFileSync(path.join(out, `${f}.js`), js);
}

/* what the stubs saw, and how the server answers */
let seen;
let server;
function reset(videoHost) {
  seen = { toSdr: 0, copies: 0, tickets: [], sampled: [] };
  server = { videoHost, tooLarge: () => false };
}

const emit = async (onProgress, steps) => {
  for (const f of steps) {
    onProgress?.(f);
    await null;
  }
};

const stubs = {
  "../auth/http": {
    async apiFetch(p, init) {
      if (p === "/meta") {
        if (!server.videoHost) return { status: 503, body: null };
        return { status: 200, body: { data: { uploads: { videoHost: server.videoHost, videoTus: true, videoExtensions: ["mov", "mp4"] }, policy: {} }, meta: {} } };
      }
      if (p === "/uploads/video") {
        seen.tickets.push(init.body.filename);
        if (server.tooLarge(init.body.filename)) return { status: 413, body: { error: { code: "payloadTooLarge" } } };
        return { status: 201, body: { data: { upload: { id: 9 }, tus: { endpoint: "e", expires: 0, headers: {} } }, meta: {} } };
      }
      throw new Error(`unexpected ${p}`);
    },
    async uploadFile(_p, _f, _fields, opts) {
      await emit(opts.onProgress, [0.4, 1]);
      return { status: 201, body: { data: { id: 5 }, meta: {} } };
    },
  },
  "../../modules/theta-video": {
    isLibraryAsset: (uri) => uri.startsWith("ph://"),
    async toSdrIfHdr(_uri, onProgress) {
      seen.toSdr += 1;
      await emit(onProgress, [0.3, 1]);
      return "file:///tmp/sdr-1.mp4";
    },
    async copyFromLibrary(_uri, onProgress) {
      seen.copies += 1;
      await emit(onProgress, [0.5, 1]);
      return "file:///tmp/video-1.mov";
    },
  },
  "./video": {
    fileSize: () => 100,
    deleteQuietly: () => {},
    async sha1OfFile(_uri, onProgress, _signal, sampled) {
      seen.sampled.push(Boolean(sampled));
      await emit(onProgress, [0.5, 1]);
      return "abc";
    },
    async tusUpload(_uri, _meta, _ticket, opts) {
      await emit(opts.onProgress, [0.25, 1]);
    },
  },
};
const load = Module._load;
Module._load = function (request, ...rest) {
  if (request in stubs) return stubs[request];
  if (request === "./transport") return load.call(this, path.join(out, "transport.js"), ...rest);
  // api.ts spreads every area's calls in; none of them is under test here.
  if (request.startsWith(".")) return new Proxy({}, { get: () => () => ({}) });
  return load.call(this, request, ...rest);
};
global.__DEV__ = false;

const { createNativeTransport } = require(path.join(out, "transport.js"));
const { createApi } = require(path.join(out, "api.js"));

const clip = { uri: "file:///clip.mov", name: "clip.mov", type: "video/quicktime" };
const photo = { uri: "file:///p.jpg", name: "p.jpg", type: "image/jpeg" };

/** One upload through a fresh api (its `/meta` is asked once per api): the phases in order, and every fraction. */
async function run(go) {
  const api = createApi(createNativeTransport(() => "token", () => {}));
  const steps = [];
  await go(api, (fraction, phase) => steps.push([fraction, phase]));
  const fractions = steps.map(([f]) => f);
  fractions.forEach((f, i) => assert.ok(i === 0 || f >= fractions[i - 1], `never backwards: ${fractions.join(", ")}`));
  assert.strictEqual(fractions.at(-1), 1, "ends full");
  return steps.map(([, p]) => p).filter((p, i, all) => p !== all[i - 1]);
}

(async () => {
  // Our own server tone-maps HDR itself (OSO-1450): no conversion on the phone.
  reset("local");
  await run((api, p) => api.uploadToGroup(1, clip, p));
  assert.strictEqual(seen.toSdr, 0, "local: no HDR to SDR on the phone");
  reset("local");
  await run((api, p) => api.uploadVideo(3, clip, p));
  assert.strictEqual(seen.toSdr, 0, "local, a DM: no HDR to SDR on the phone");
  // ...and the fingerprint hashes a sample, not the whole clip (OSO-1473).
  assert.deepStrictEqual(seen.sampled, [true], "local: sampled hash");
  reset("local");
  await run((api, p) => api.uploadVideo(3, { ...clip, uri: "ph://ABC" }, p));
  assert.deepStrictEqual(seen.sampled, [true], "local, a library video: sampled hash");

  // Bunny mangles HLG (OSO-1157): an HDR clip is converted first.
  reset("bunny");
  await run((api, p) => api.uploadToGroup(1, clip, p));
  assert.strictEqual(seen.toSdr, 1, "bunny: HDR to SDR");
  assert.deepStrictEqual(seen.tickets, ["clip.mp4"], "the SDR copy goes");
  assert.deepStrictEqual(seen.sampled, [false], "bunny: the whole file is hashed");

  // `/meta` did not answer: today's behaviour, converted.
  reset(undefined);
  await run((api, p) => api.uploadVideo(3, clip, p));
  assert.strictEqual(seen.toSdr, 1, "unknown host: HDR to SDR");
  assert.deepStrictEqual(seen.sampled, [false], "unknown host: the whole file is hashed");

  // The phases, in order.
  reset("local");
  assert.deepStrictEqual(await run((api, p) => api.uploadToGroup(1, clip, p)), ["preparing", "uploading"]);
  reset("bunny");
  assert.deepStrictEqual(await run((api, p) => api.uploadToGroup(1, clip, p)), ["converting", "preparing", "uploading"]);

  // The SDR copy over the cap: the original goes after it, and the bar holds rather than restart.
  reset("bunny");
  server.tooLarge = (name) => name.endsWith(".mp4");
  assert.deepStrictEqual(await run((api, p) => api.uploadVideo(3, clip, p)), ["converting", "preparing", "uploading"]);
  assert.deepStrictEqual(seen.tickets, ["clip.mp4", "clip.mov"]);

  // A library video (the DM's recent strip): its copy is the conversion phase.
  reset("local");
  assert.deepStrictEqual(await run((api, p) => api.uploadVideo(3, { ...clip, uri: "ph://ABC" }, p)), ["converting", "preparing", "uploading"]);
  assert.deepStrictEqual([seen.copies, seen.toSdr], [1, 0]);
  // ...and as an ordinary file to a server without TUS.
  reset("local");
  assert.deepStrictEqual(await run((api, p) => api.upload(3, { ...clip, uri: "ph://ABC" }, p)), ["converting", "uploading"]);

  // A photo is only ever uploading.
  reset("local");
  assert.deepStrictEqual(await run((api, p) => api.uploadToGroup(1, photo, p)), ["uploading"]);

  console.log("video phases: all assertions passed");
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
