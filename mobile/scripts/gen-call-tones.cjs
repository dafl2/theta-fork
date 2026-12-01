/**
 * The call sounds (R11), generated, never copied: 16-bit mono 16 kHz WAVs with
 * the web's values (next-app/experiments/calls/tones.ts), sine at gain 0.15
 * with 5 ms fades. Each file is one cycle; the app loops ringback and busy.
 * From mobile/:
 *
 *   node scripts/gen-call-tones.cjs           # writes modules/theta-calls/ios/Resources/Sounds/*.wav
 *   node scripts/gen-call-tones.cjs --check   # fails when a committed file differs
 */
const fs = require("fs");
const path = require("path");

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
fs.mkdirSync(dir, { recursive: true });
for (const [name, segments] of Object.entries(TONES)) {
  const file = path.join(dir, `${name}.wav`);
  const bytes = wav(segments);
  if (check) {
    if (!fs.existsSync(file) || !fs.readFileSync(file).equals(bytes)) stale.push(name);
  } else {
    fs.writeFileSync(file, bytes);
  }
}
if (stale.length > 0) {
  console.error(`stale call tones: ${stale.join(", ")}; run node scripts/gen-call-tones.cjs`);
  process.exit(1);
}
