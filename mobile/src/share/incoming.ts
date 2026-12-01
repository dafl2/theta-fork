import { Directory, File, Paths } from "expo-file-system";
import { router } from "expo-router";
import * as Sharing from "expo-sharing";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { AppState } from "react-native";

/** A picture or video shared to Theta, as a file the app can read. */
export type SharedFile = { uri: string; name: string; type: string };

/**
 * PICTURES AND VIDEOS SHARED TO THETA FROM ANOTHER APP (OSO-1585).
 *
 * The phone's share menu hands them to expo-sharing (its iPhone share
 * extension, Android's SEND intents; plugins/withShareInto.js), which opens
 * the app at `theta://expo-sharing`. `useIncomingShares`, in the shell, takes
 * them once somebody is signed in and opens "Del i Theta" (app/del.tsx) with
 * them. There the member picks a conversation or a group, and the files go to
 * that one's composer: `sendTo` names it, and the composer takes them with
 * `useSharedFor` — the thread's (`dm:{id}`) or the post composer that choice
 * opened (`post:{slug}:{share}`). Signed out, they wait with expo-sharing
 * until the shell is up.
 *
 * Taken, the files are copied to a folder of the app's own and expo-sharing
 * is cleared: it keeps a share until told otherwise (an iPhone's across
 * launches), and clearing deletes its files, which an upload may still be
 * reading.
 */
type State = {
  /** Shared, and no place chosen yet: what "Del i Theta" shows. */
  waiting: SharedFile[];
  /** A place was chosen: its composer takes them. */
  bound: { target: string; files: SharedFile[] } | null;
};

let state: State = { waiting: [], bound: null };
const listeners = new Set<() => void>();
const set = (next: State) => {
  state = next;
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/** The files waiting for a place. */
export function useWaitingShare(): SharedFile[] {
  return useSyncExternalStore(subscribe, () => state.waiting);
}

/** The waiting files go to this composer, which is about to open. */
export function sendTo(target: string) {
  if (!state.waiting.length) return;
  const bound = { target, files: state.waiting };
  set({ waiting: [], bound });
  // Not taken (the thread did not load, the member went elsewhere): not kept
  // for the next time that conversation happens to be opened.
  setTimeout(() => {
    if (state.bound === bound) set({ ...state, bound: null });
  }, UNTAKEN_MS);
}

/** How long a chosen composer has to come up and take its files. */
const UNTAKEN_MS = 20_000;

/** "Del i Theta" was closed without a choice. */
export function dropWaiting() {
  if (state.waiting.length) set({ ...state, waiting: [] });
}

/**
 * A composer's: the files shared to it, handed over once — when it mounts
 * with them waiting, or when they are sent to it while it is up (the thread
 * the member was already in). Only while its screen is `focused`: the same
 * conversation may be open further down a stack, out of sight, and under
 * "Del i Theta" nothing is focused until that page has gone.
 */
export function useSharedFor(target: string | undefined, take: (files: SharedFile[]) => void, focused = true) {
  const bound = useSyncExternalStore(subscribe, () => state.bound);
  const takeNow = useRef(take);
  takeNow.current = take;
  useEffect(() => {
    // Read again: another composer with the same name may have taken them in this same turn.
    if (!focused || !target || bound?.target !== target || state.bound !== bound) return;
    set({ ...state, bound: null });
    takeNow.current(bound.files);
  }, [target, bound, focused]);
}

/** `theta://expo-sharing`: how expo-sharing says a share arrived, on both phones (app/+native-intent.tsx). */
export const isShareLink = (url: string) => /^theta(-dev)?:\/\/\/?expo-sharing\/?(\?.*)?$/i.test(url);

/** How many files one share carries: a message's ten (MAX_ATTACHMENTS). */
const MAX_FILES = 10;
const DAY_MS = 24 * 60 * 60 * 1000;
const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/heic": "heic", "image/heif": "heif", "image/gif": "gif", "image/webp": "webp", "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm" };

/** The server files an upload by its extension: a name without one gets its type's. */
function named(name: string | null, type: string, i: number): string {
  const ext = EXT[type] ?? (type.startsWith("video/") ? "mp4" : "jpg");
  const given = (name ?? "").replace(/[/\\]/g, "_").trim();
  if (!given) return `delt-${i + 1}.${ext}`;
  return /\.[a-z0-9]{1,5}$/i.test(given) ? given : `${given}.${ext}`;
}

const sharedRoot = () => new Directory(Paths.cache, "theta-shared");

/** Files from a day ago or more: sent or abandoned by now. Newer ones may still be uploading. */
function dropOldShared() {
  try {
    const root = sharedRoot();
    if (!root.exists) return;
    for (const old of root.list()) if (old instanceof Directory && Number(old.name) < Date.now() - DAY_MS) old.delete();
  } catch {
    // Left for next time.
  }
}

/** A picture's or a video's type: its own, or where that is too vague (a name without an extension) what it was shared as. */
function mediaType(p: { contentMimeType?: string | null; mimeType?: string; contentType?: string | null; shareType?: string }): string | null {
  const own = p.contentMimeType ?? p.mimeType ?? "";
  if (own.startsWith("image/") || own.startsWith("video/")) return own;
  const kind = p.contentType ?? p.shareType;
  return kind === "image" ? "image/jpeg" : kind === "video" ? "video/mp4" : null;
}

/** What expo-sharing holds, as files of the app's own; expo-sharing is then cleared. */
async function takeShared(): Promise<SharedFile[]> {
  try {
    if (!Sharing.getSharedPayloads().length) return [];
  } catch {
    // An iPhone build from before the share extension (1.0.10, given this JS
    // by an EAS Update) has no app group to read: nothing can have been
    // shared, and it throws at every look (THETA-MOBILE-V).
    return [];
  }
  const files: SharedFile[] = [];
  try {
    const shared = await Sharing.getResolvedSharedPayloadsAsync();
    dropOldShared();
    const root = sharedRoot();
    if (!root.exists) root.create();
    const out = new Directory(root, String(Date.now()));
    out.create();
    for (const [i, p] of shared.slice(0, MAX_FILES).entries()) {
      const type = mediaType(p);
      if (!p.contentUri || !type) continue;
      try {
        // A folder each: two files may share a name.
        const dir = new Directory(out, String(i));
        dir.create();
        const to = new File(dir, named(p.originalName, type, i));
        // Moved, not copied (expo-sharing made its own copy already: a long
        // video would be written twice), and waited for: what is left with
        // expo-sharing is deleted right after (below).
        const from = new File(p.contentUri);
        await from.move(to).catch(() => from.copy(to));
        if (to.exists && to.size > 0) files.push({ uri: to.uri, name: to.name, type });
      } catch {
        // One file that cannot be read does not stop the others.
      }
    }
  } catch {
    // Nothing readable: the share is dropped below, or it would come back at every look.
  }
  Sharing.clearSharedPayloads();
  return files;
}

/** Somebody is signed in and the shell is up: only then are shares taken (they wait with expo-sharing until). */
let ready = false;
let looking = false;
let again = false;
let pageOpen = false;

/** "Del i Theta" is on screen (app/del.tsx): a new share replaces its files, and does not push a second page. */
export function sharePageOpen(open: boolean) {
  pageOpen = open;
}

/** Look for a share; open "Del i Theta" if there is one. */
export async function lookForShare() {
  if (!ready) return;
  if (looking) {
    again = true;
    return;
  }
  looking = true;
  try {
    do {
      again = false;
      const files = await takeShared();
      if (files.length) {
        set({ waiting: files, bound: null });
        if (!pageOpen) router.push("/del" as never);
      }
    } while (again);
  } finally {
    looking = false;
  }
}

/**
 * The shell's: look when it comes up (the app was started by a share, or the
 * member has just signed in), each time the app comes to the front, and when
 * expo-sharing's link arrives (app/+native-intent.tsx).
 */
export function useIncomingShares(signedIn: boolean) {
  useEffect(() => {
    if (!signedIn) return;
    ready = true;
    dropOldShared();
    void lookForShare();
    const front = AppState.addEventListener("change", (s) => {
      if (s === "active") void lookForShare();
    });
    return () => {
      ready = false;
      // Signed out: what was shared is not the next account's.
      set({ waiting: [], bound: null });
      front.remove();
    };
  }, [signedIn]);
}
