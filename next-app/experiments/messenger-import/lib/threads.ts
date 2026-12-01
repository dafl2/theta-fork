import { parseFacebookThread, type FbFile } from "./facebook";
import type { ImportThread, MediaKind, ThreadSummary } from "./types";
import type { ZipArchive, ZipEntry } from "./zip";

/**
 * FINDING AND LOADING THREADS ACROSS EVERY PART OF AN EXPORT.
 *
 * Meta splits one export over several independent zips and does not keep a
 * thread together: its message_1.json can be in part 2 and its photos in
 * part 1. So nothing here asks "which archive" — every lookup goes through
 * one index of all parts by path.
 */

export type EntryIndex = Map<string, { archive: ZipArchive; entry: ZipEntry }>;

/** A later part wins on a duplicate path — re-adding a part re-reads it. */
export function buildEntryIndex(archives: ZipArchive[]): EntryIndex {
  const index: EntryIndex = new Map();
  for (const archive of archives) for (const entry of archive.entries) index.set(entry.path, { archive, entry });
  return index;
}

/**
 * Picked parts that are one part twice — a download saved again under a new
 * name. It adds nothing, and the part it was taken for is still missing,
 * which `mediaStats` can count but not explain. As `[first, again]` names.
 */
export function duplicateParts(archives: ZipArchive[]): [string, string][] {
  const seen = new Map<string, string>();
  const duplicates: [string, string][] = [];
  for (const archive of archives) {
    const listing = archive.entries.map((e) => `${e.path}\0${e.size}`).join("\n");
    const first = seen.get(listing);
    if (first === undefined) seen.set(listing, archive.name);
    else duplicates.push([first, archive.name]);
  }
  return duplicates;
}

const BUCKETS = "(?:inbox|e2ee_cutover|archived_threads|filtered_threads|message_requests)";
// Any prefix: current exports nest under your_facebook_activity/, older ones did not.
const FB_JSON = new RegExp(`^(.*messages/${BUCKETS}/[^/]+)/message_(\\d+)\\.json$`);
const FB_HTML = new RegExp(`(?:^|/)messages/${BUCKETS}/[^/]+/message_\\d+\\.html$`);

async function readJson(index: EntryIndex, path: string): Promise<unknown> {
  const hit = index.get(path);
  if (!hit) throw new Error(`${path}: not in any of the selected files`);
  return JSON.parse(await hit.archive.readText(hit.entry));
}

/**
 * Lists threads from paths alone — a big export has thousands, and parsing
 * each to show a list would read gigabytes.
 *
 * `htmlOnly` is true when the member exported in HTML instead of JSON —
 * there is nothing to import, and the UI should tell them to export again.
 */
export async function discoverThreads(
  archives: ZipArchive[],
): Promise<{ threads: ThreadSummary[]; htmlOnly: boolean }> {
  const index = buildEntryIndex(archives);
  const folders = new Map<string, { n: number; path: string }[]>();
  let sawHtml = false;
  for (const path of index.keys()) {
    const m = FB_JSON.exec(path);
    if (m) {
      const list = folders.get(m[1]) ?? [];
      list.push({ n: Number(m[2]), path });
      folders.set(m[1], list);
    } else if (FB_HTML.test(path)) sawHtml = true;
  }

  const threads: ThreadSummary[] = [...folders].map(([folder, files]) => ({
    source: "facebook",
    key: folder,
    // A placeholder until loadThreadHeader: "jensjensen_1234567" → "jensjensen".
    title: folder.slice(folder.lastIndexOf("/") + 1).replace(/_\d+$/, ""),
    participants: [],
    jsonPaths: files.sort((a, b) => a.n - b.n).map((f) => f.path),
    mediaDir: folder,
  }));

  return { threads, htmlOnly: threads.length === 0 && sawHtml };
}

/**
 * Title and participants from the first JSON only. The count is an upper
 * bound before dropping system lines and calls: the classic format's last
 * message_N file is usually partial.
 */
export async function loadThreadHeader(
  archives: ZipArchive[],
  summary: ThreadSummary,
): Promise<{ title: string; participants: string[]; messageCountEstimate: number }> {
  const path = summary.jsonPaths[0];
  const json = (await readJson(buildEntryIndex(archives), path)) as FbFile;
  const count = (json.messages?.length ?? 0) * summary.jsonPaths.length;
  const head = parseFacebookThread(summary.key, [{ path, json: { ...json, messages: [] } }]);
  return { title: head.title, participants: head.participants, messageCountEstimate: count };
}

export async function loadThread(archives: ZipArchive[], summary: ThreadSummary): Promise<ImportThread> {
  const index = buildEntryIndex(archives);
  const files = await Promise.all(
    summary.jsonPaths.map(async (path) => ({ path, json: (await readJson(index, path)) as FbFile })),
  );
  return parseFacebookThread(summary.key, files);
}

export type MediaStats = Record<MediaKind, { count: number; bytes: number; missing: string[] }>;

/**
 * What an import will upload, per kind. `missing` is media the messages
 * point at that no selected part contains — usually a part the member has
 * not added yet.
 */
export function mediaStats(thread: ImportThread, index: EntryIndex): MediaStats {
  const stats: MediaStats = {
    image: { count: 0, bytes: 0, missing: [] },
    video: { count: 0, bytes: 0, missing: [] },
    audio: { count: 0, bytes: 0, missing: [] },
    file: { count: 0, bytes: 0, missing: [] },
  };
  const seen = new Set<string>();
  for (const { media } of thread.messages) {
    for (const { path, kind } of media) {
      if (seen.has(path)) continue;
      seen.add(path);
      const hit = index.get(path);
      stats[kind].count++;
      if (hit) stats[kind].bytes += hit.entry.size;
      else stats[kind].missing.push(path);
    }
  }
  return stats;
}
