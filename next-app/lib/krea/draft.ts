/**
 * KREARUMMET'S DRAFT: the unfinished karton, kept on the device so closing
 * the dialog (or the tab) loses nothing. In IndexedDB, not localStorage like
 * the perleplade's: the photos are megabytes, and IndexedDB keeps their bytes
 * as they are.
 *
 * One draft per SHEET: whose it is and what it is for (the caller's
 * `draftKey`, such as one member's cover for one group) in one cover shape.
 * Another member on the same device, or the same member in another group,
 * has another sheet. A photo is written once, when it arrives; the scene is
 * small and written a moment after it settles (so the last fraction of a
 * second before a reload can be lost). Every call swallows its own failure:
 * with storage blocked the craft room still works, it just forgets.
 */
import type { Scene } from "./collage";

const DB = "theta-krea";
const STORE = "draft";

export type DraftScene = {
  scene: Scene;
  /** The next id to hand out, so restored pieces and new ones never share one. */
  nextId: number;
  /** Photo id → the id of its black-and-white copy. */
  greyOf: [string, string][];
  /** The URLs of photos the cropper handed over this far (see `KreaDialog`). */
  handed?: string[];
  /** A sheet of karton has been picked: the craft room opens on the table, not the shelf. */
  chosen?: boolean;
  /** Photos taken off the table again. Their bytes stay while a piece is cut from them. */
  away?: string[];
};
export type DraftPhoto = { id: string; blob: Blob };

/** Names one sheet: the caller's key (no `|` or `:` in it) and the cover's shape. */
export const kreaSheet = (owner: string, aspect: number) => `${owner}|${aspect.toFixed(4)}`;

const prefix = (sheet: string) => `${sheet}:`;

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await open();
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const req = run(t.objectStore(STORE));
      t.oncomplete = () => resolve(req ? req.result : undefined);
      t.onerror = t.onabort = () => reject(t.error);
    });
  } finally {
    db.close();
  }
}

/** Everything of one sheet's draft: keys from "<sheet>:" up to the end of that prefix. */
const range = (sheet: string) => IDBKeyRange.bound(prefix(sheet), prefix(sheet) + "￿");

export async function savePhoto(sheet: string, photo: DraftPhoto): Promise<void> {
  try {
    await tx("readwrite", (s) => s.put({ id: photo.id, blob: photo.blob }, `${prefix(sheet)}photo:${photo.id}`));
  } catch {
    // Storage blocked or full: the photo is still on the table, just not kept.
  }
}

/** Forgets photos nothing is cut from any more. */
export async function dropPhotos(sheet: string, ids: string[]): Promise<void> {
  if (!ids.length) return;
  try {
    await tx("readwrite", (s) => {
      for (const id of ids) s.delete(`${prefix(sheet)}photo:${id}`);
    });
  } catch {
    // They stay in storage and are simply not shown.
  }
}

export async function saveScene(sheet: string, draft: DraftScene): Promise<void> {
  try {
    await tx("readwrite", (s) => s.put(draft, `${prefix(sheet)}scene`));
  } catch {
    // As above.
  }
}

export async function readDraft(sheet: string): Promise<{ draft: DraftScene; photos: DraftPhoto[] } | null> {
  try {
    const draft = (await tx<DraftScene>("readonly", (s) => s.get(`${prefix(sheet)}scene`))) ?? null;
    if (!draft || !Array.isArray(draft.scene?.pieces)) return null;
    const photos = (await tx<DraftPhoto[]>("readonly", (s) => s.getAll(IDBKeyRange.bound(`${prefix(sheet)}photo:`, `${prefix(sheet)}photo:￿`)))) ?? [];
    return { draft, photos };
  } catch {
    return null;
  }
}

/**
 * Forgets one sheet's draft. The caller does this once the cover made from it
 * is saved, not when the dialog hands the picture over: someone who backs out
 * of the cropper still has their karton next time.
 */
export async function clearKreaDraft(sheet: string): Promise<void> {
  try {
    await tx("readwrite", (s) => s.delete(range(sheet)));
  } catch {
    // Nothing kept, nothing to forget.
  }
}
