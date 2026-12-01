/**
 * The call sounds (R11), generated, never copied: 16-bit mono 16 kHz WAVs with
 * the web's values (next-app/experiments/calls/tones.ts), sine at gain 0.15
 * with 5 ms fades. Each file is one cycle; the app loops busy. `ringback.wav`
 * (425 Hz) is only the fallback, as on the web.
 *
 * The ringback is the web's rendered tune (Ruling D): next-app/public/sounds/ringback.flac
 * as ALAC in `ringback.caf` (ffmpeg, lossless, sample-exact), with `ringback.json`
 * beside it: the loop points of next-app/experiments/calls/ringbackFile.ts (the
 * intro once, then the verse looped) and the hashes the check compares, so the
 * check needs no ffmpeg. From mobile/:
 *
 *   node scripts/gen-call-tones.cjs           # writes modules/theta-calls/ios/Resources/Sounds/*
 *   node scripts/gen-call-tones.cjs --check   # fails when a committed file differs
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { spawnSync } = require("child_process");

const RATE = 16000;
const GAIN = 0.15;
const FADE = 0.005;

/** [frequency in Hz, or null for silence, seconds] */
const TONES = {
  ringback: [[425, 1], [null, 4]],
  busy: [[425, 0.5], [null, 0.5]],
  end: [[425, 0.3]],
  join: [[660, 0.12], [880, 0.12]],
  leave: [[880, 0.12], [660, 0.12]],
};

function wav(segments) {
  const samples = [];
  for (const [freq, seconds] of segments) {
    const n = Math.round(seconds * RATE);
    const fade = Math.round(FADE * RATE);
    for (let i = 0; i < n; i++) {
      if (freq === null) {
        samples.push(0);
        continue;
      }
      const env = Math.min(1, i / fade, (n - 1 - i) / fade);
      samples.push(Math.round(Math.sin((2 * Math.PI * freq * i) / RATE) * GAIN * env * 32767));
    }
  }
  const data = Buffer.alloc(samples.length * 2);
  samples.forEach((s, i) => data.writeInt16LE(s, i * 2));
  const h = Buffer.alloc(44);
  h.write("RIFF", 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write("WAVE", 8);
  h.write("fmt ", 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); // PCM
  h.writeUInt16LE(1, 22); // mono
  h.writeUInt32LE(RATE, 24);
  h.writeUInt32LE(RATE * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

const dir = path.resolve(__dirname, "../modules/theta-calls/ios/Resources/Sounds");
const check = process.argv.includes("--check");
let stale = [];
if (!check) fs.mkdirSync(dir, { recursive: true });
for (const [name, segments] of Object.entries(TONES)) {
  const file = path.join(dir, `${name}.wav`);
  const bytes = wav(segments);
  if (check) {
    if (!fs.existsSync(file) || !fs.readFileSync(file).equals(bytes)) stale.push(name);
  } else {
    fs.writeFileSync(file, bytes);
  }
}
const repo = path.resolve(__dirname, "../..");
const flac = path.join(repo, "next-app/public/sounds/ringback.flac");
const sha = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");

/** RINGBACK_LOOP_START and RINGBACK_LOOP_END, in seconds. */
function loopPoints() {
  const src = fs.readFileSync(path.join(repo, "next-app/experiments/calls/ringbackFile.ts"), "utf8");
  const read = (name) => Number(new RegExp(`${name} = ([0-9.]+);`).exec(src)?.[1]);
  return { loopStart: read("RINGBACK_LOOP_START"), loopEnd: read("RINGBACK_LOOP_END") };
}

/**
 * ffmpeg's CAF leaves the last ALAC packet's padding in the packet table (`pakt`):
 * Apple would decode a little silence past the end. Set the valid and remainder frames.
 */
function fixPacketTable(caf, frames) {
  let i = 8;
  let framesPerPacket = 0;
  while (i + 12 <= caf.length) {
    const type = caf.toString("latin1", i, i + 4);
    const size = Number(caf.readBigInt64BE(i + 4));
    // desc: sample rate (8), format id, flags, bytes per packet, then frames per packet.
    if (type === "desc") framesPerPacket = caf.readUInt32BE(i + 12 + 20);
    if (type === "pakt") {
      if (!framesPerPacket) throw new Error("ringback.caf: no frames per packet");
      const packets = Number(caf.readBigInt64BE(i + 12));
      caf.writeBigInt64BE(BigInt(frames), i + 20); // valid frames
      caf.writeInt32BE(0, i + 28); // priming
      caf.writeInt32BE(packets * framesPerPacket - frames, i + 32); // remainder
      return caf;
    }
    if (size < 0) break;
    i += 12 + size;
  }
  throw new Error("ringback.caf: no packet table");
}

function ringbackCaf() {
  const ffmpeg = (args) => {
    const r = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-i", flac, ...args], { maxBuffer: 64 << 20 });
    if (r.status !== 0) throw new Error(`ffmpeg failed: ${r.error ?? r.stderr}`);
    return r.stdout;
  };
  const frames = ffmpeg(["-f", "s16le", "-"]).length / 2;
  // CAF's packet table needs a seekable output.
  const tmp = fs.mkdtempSync(path.join(require("os").tmpdir(), "ringback-"));
  try {
    const out = path.join(tmp, "ringback.caf");
    ffmpeg(["-y", "-map_metadata", "-1", "-fflags", "+bitexact", "-flags:a", "+bitexact", "-c:a", "alac", out]);
    return fixPacketTable(fs.readFileSync(out), frames);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

const cafFile = path.join(dir, "ringback.caf");
const jsonFile = path.join(dir, "ringback.json");
const describe = (caf) =>
  `${JSON.stringify({ ...loopPoints(), source: sha(fs.readFileSync(flac)), caf: sha(caf) }, null, 2)}\n`;
if (check) {
  const caf = fs.existsSync(cafFile) ? fs.readFileSync(cafFile) : null;
  if (!caf || !fs.existsSync(jsonFile) || fs.readFileSync(jsonFile, "utf8") !== describe(caf)) stale.push("ringback");
} else {
  const caf = ringbackCaf();
  fs.writeFileSync(cafFile, caf);
  fs.writeFileSync(jsonFile, describe(caf));
}

if (stale.length > 0) {
  console.error(`stale call tones: ${stale.join(", ")}; run node scripts/gen-call-tones.cjs`);
  process.exit(1);
}
