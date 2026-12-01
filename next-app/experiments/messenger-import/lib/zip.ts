/**
 * A RANDOM-ACCESS ZIP READER over a `Blob`, just big enough for Facebook's
 * "Download your information" export.
 *
 * WHY NOT A LIBRARY. The export is 2+ GB split over several parts, and the
 * popular browser zip libraries either read the whole file into memory or
 * bring a deflate implementation the browser already ships as
 * `DecompressionStream`. Everything here is `blob.slice()`: listing a 4 GB
 * part reads its last 64 KB and its central directory, and reading one
 * photo reads that photo.
 *
 * Not verified: CRCs (a corrupt entry shows up as a broken image, which is
 * what the member would see anyway) and multi-disk archives (Meta splits
 * into independent zips, not spanned ones).
 */

export interface ZipEntry {
  /** Full path from the archive root, as Meta's JSON `uri`s spell it. */
  path: string;
  compressedSize: number;
  size: number;
  /** 0 = stored, 8 = deflate; anything else fails at read time. */
  method: number;
  /** General-purpose flags; bit 0 means encrypted. */
  flags: number;
  /** Where the LOCAL header starts — the data is after it, not here. */
  offset: number;
}

export interface ZipArchive {
  name: string;
  entries: ZipEntry[];
  readEntry(entry: ZipEntry): Promise<Blob>;
  readText(entry: ZipEntry): Promise<string>;
}

const EOCD_SIG = 0x06054b50;
const ZIP64_LOCATOR_SIG = 0x07064b50;
const ZIP64_EOCD_SIG = 0x06064b50;
const CENTRAL_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;
const SATURATED = 0xffffffff;

/** 22-byte EOCD plus the longest comment a zip can carry (65535). */
const EOCD_SEARCH = 22 + 0xffff;

async function view(file: Blob, start: number, end: number): Promise<DataView> {
  return new DataView(await file.slice(start, end).arrayBuffer());
}

/** Past 2^53 a Number loses bytes; no export is within a factor 1000 of that. */
function u64(v: DataView, at: number): number {
  return Number(v.getBigUint64(at, true));
}

export async function openZip(file: Blob, name = ""): Promise<ZipArchive> {
  const tailStart = Math.max(0, file.size - EOCD_SEARCH);
  const tail = await view(file, tailStart, file.size);
  let eocd = -1;
  // The record is 22 bytes plus its comment, and nothing follows the comment —
  // so a real one ends exactly at the end of the file. That is the test, not
  // the signature alone: a comment may contain the signature's bytes.
  for (let i = tail.byteLength - 22; i >= 0; i--) {
    if (tail.getUint32(i, true) === EOCD_SIG && i + 22 + tail.getUint16(i + 20, true) === tail.byteLength) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error(`${name || "file"}: not a zip archive`);

  let cdSize = tail.getUint32(eocd + 12, true);
  let cdOffset = tail.getUint32(eocd + 16, true);

  // A zip64 locator, when present, sits immediately before the EOCD and its
  // record is authoritative — Meta's parts pass 4 GB, where the 32-bit
  // fields hold 0xFFFFFFFF and mean nothing.
  const eocdAbs = tailStart + eocd;
  if (eocdAbs >= 20) {
    const loc = await view(file, eocdAbs - 20, eocdAbs);
    if (loc.getUint32(0, true) === ZIP64_LOCATOR_SIG) {
      const recAt = u64(loc, 8);
      const rec = await view(file, recAt, recAt + 56);
      if (rec.getUint32(0, true) !== ZIP64_EOCD_SIG) {
        throw new Error(`${name}: corrupt zip64 directory`);
      }
      cdSize = u64(rec, 40);
      cdOffset = u64(rec, 48);
    }
  }

  const cd = await view(file, cdOffset, cdOffset + cdSize);
  const utf8 = new TextDecoder();
  const entries: ZipEntry[] = [];
  // Walk by signature rather than trusting the entry count, which is the
  // one EOCD field writers most often get wrong past 65535 entries.
  for (let p = 0; p + 46 <= cd.byteLength && cd.getUint32(p, true) === CENTRAL_SIG; ) {
    const nameLen = cd.getUint16(p + 28, true);
    const extraLen = cd.getUint16(p + 30, true);
    const commentLen = cd.getUint16(p + 32, true);
    let compressedSize = cd.getUint32(p + 20, true);
    let size = cd.getUint32(p + 24, true);
    let offset = cd.getUint32(p + 42, true);

    // The zip64 extra field lists ONLY the saturated values, in this order.
    for (let x = p + 46 + nameLen, end = x + extraLen; x + 4 <= end; ) {
      const id = cd.getUint16(x, true);
      const len = cd.getUint16(x + 2, true);
      if (id === 0x0001) {
        let f = x + 4;
        if (size === SATURATED) {
          size = u64(cd, f);
          f += 8;
        }
        if (compressedSize === SATURATED) {
          compressedSize = u64(cd, f);
          f += 8;
        }
        if (offset === SATURATED) offset = u64(cd, f);
      }
      x += 4 + len;
    }

    // Always UTF-8 whatever bit 11 says: Meta's paths are ASCII, and ASCII
    // decodes the same either way.
    const path = utf8.decode(new Uint8Array(cd.buffer, p + 46, nameLen));
    if (!path.endsWith("/")) {
      entries.push({
        path,
        compressedSize,
        size,
        method: cd.getUint16(p + 10, true),
        flags: cd.getUint16(p + 8, true),
        offset,
      });
    }
    p += 46 + nameLen + extraLen + commentLen;
  }

  async function readEntry(entry: ZipEntry): Promise<Blob> {
    if (entry.flags & 1) throw new Error(`${entry.path}: encrypted entries are not supported`);
    if (entry.method !== 0 && entry.method !== 8) {
      throw new Error(`${entry.path}: unsupported compression method ${entry.method}`);
    }
    // The local header's extra field is not the central one — writers pad
    // or add timestamps there — so the data offset has to come from it.
    const local = await view(file, entry.offset, entry.offset + 30);
    if (local.getUint32(0, true) !== LOCAL_SIG) throw new Error(`${entry.path}: corrupt local header`);
    const start = entry.offset + 30 + local.getUint16(26, true) + local.getUint16(28, true);
    const data = file.slice(start, start + entry.compressedSize);
    if (entry.method === 0) return data;
    return new Response(data.stream().pipeThrough(new DecompressionStream("deflate-raw"))).blob();
  }

  return {
    name,
    entries,
    readEntry,
    readText: async (entry) => (await readEntry(entry)).text(),
  };
}
