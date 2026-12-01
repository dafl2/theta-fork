import { crc32, deflateRawSync } from "node:zlib";

/**
 * A just-enough zip WRITER for building fixtures in tests, so no binary zip
 * is checked in and every case states the bytes it is about.
 *
 * `zip64` writes every size and offset as 0xFFFFFFFF with the real values in
 * a zip64 extra field, and adds the zip64 end record and locator — the shape
 * Meta's 4 GB+ parts have, without needing 4 GB.
 */
export interface FixtureEntry {
  path: string;
  data?: string | Uint8Array<ArrayBuffer>;
  deflate?: boolean;
  /** Padding in the LOCAL header only, which the central directory does not mention. */
  localExtra?: number;
  method?: number;
  flags?: number;
}

export function makeZip(entries: FixtureEntry[], opts: { zip64?: boolean } = {}): Blob {
  const zip64 = !!opts.zip64;
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  const central: Uint8Array<ArrayBuffer>[] = [];
  let offset = 0;

  for (const e of entries) {
    const raw = typeof e.data === "string" ? new TextEncoder().encode(e.data) : (e.data ?? new Uint8Array());
    const body = e.deflate ? new Uint8Array(deflateRawSync(raw)) : raw;
    const method = e.method ?? (e.deflate ? 8 : 0);
    const name = new TextEncoder().encode(e.path);
    const crc = crc32(raw);

    const localExtra = e.localExtra ?? 0;
    const local = new DataView(new ArrayBuffer(30 + name.length + localExtra));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, e.flags ?? 0, true);
    local.setUint16(8, method, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, body.length, true);
    local.setUint32(22, raw.length, true);
    local.setUint16(26, name.length, true);
    local.setUint16(28, localExtra, true);
    new Uint8Array(local.buffer).set(name, 30);
    // An unknown extra-field id, so a reader that parsed it would skip it.
    if (localExtra >= 4) {
      local.setUint16(30 + name.length, 0xcafe, true);
      local.setUint16(32 + name.length, localExtra - 4, true);
    }

    const extraLen = zip64 ? 4 + 24 : 0;
    const cd = new DataView(new ArrayBuffer(46 + name.length + extraLen));
    cd.setUint32(0, 0x02014b50, true);
    cd.setUint16(4, 45, true);
    cd.setUint16(6, zip64 ? 45 : 20, true);
    cd.setUint16(8, e.flags ?? 0, true);
    cd.setUint16(10, method, true);
    cd.setUint32(16, crc, true);
    cd.setUint32(20, zip64 ? 0xffffffff : body.length, true);
    cd.setUint32(24, zip64 ? 0xffffffff : raw.length, true);
    cd.setUint16(28, name.length, true);
    cd.setUint16(30, extraLen, true);
    cd.setUint32(42, zip64 ? 0xffffffff : offset, true);
    new Uint8Array(cd.buffer).set(name, 46);
    if (zip64) {
      const x = 46 + name.length;
      cd.setUint16(x, 0x0001, true);
      cd.setUint16(x + 2, 24, true);
      cd.setBigUint64(x + 4, BigInt(raw.length), true);
      cd.setBigUint64(x + 12, BigInt(body.length), true);
      cd.setBigUint64(x + 20, BigInt(offset), true);
    }

    chunks.push(new Uint8Array(local.buffer), body);
    central.push(new Uint8Array(cd.buffer));
    offset += local.byteLength + body.length;
  }

  const cdOffset = offset;
  const cdSize = central.reduce((n, c) => n + c.length, 0);
  chunks.push(...central);

  if (zip64) {
    const rec = new DataView(new ArrayBuffer(56));
    rec.setUint32(0, 0x06064b50, true);
    rec.setBigUint64(4, BigInt(44), true);
    rec.setUint16(12, 45, true);
    rec.setUint16(14, 45, true);
    rec.setBigUint64(24, BigInt(entries.length), true);
    rec.setBigUint64(32, BigInt(entries.length), true);
    rec.setBigUint64(40, BigInt(cdSize), true);
    rec.setBigUint64(48, BigInt(cdOffset), true);
    const loc = new DataView(new ArrayBuffer(20));
    loc.setUint32(0, 0x07064b50, true);
    loc.setBigUint64(8, BigInt(cdOffset + cdSize), true);
    loc.setUint32(16, 1, true);
    chunks.push(new Uint8Array(rec.buffer), new Uint8Array(loc.buffer));
  }

  const eocd = new DataView(new ArrayBuffer(22));
  eocd.setUint32(0, 0x06054b50, true);
  eocd.setUint16(8, zip64 ? 0xffff : entries.length, true);
  eocd.setUint16(10, zip64 ? 0xffff : entries.length, true);
  eocd.setUint32(12, zip64 ? 0xffffffff : cdSize, true);
  eocd.setUint32(16, zip64 ? 0xffffffff : cdOffset, true);
  chunks.push(new Uint8Array(eocd.buffer));

  return new Blob(chunks);
}
