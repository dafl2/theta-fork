import Constants from "expo-constants";
import { File, Paths } from "expo-file-system";
import { Platform } from "react-native";
import * as MediaLibrary from "expo-media-library/legacy";

import { mediaUrl } from "../ui/Avatar";

/**
 * Whether this build may save to the photos at all. iOS needs the "save to
 * photos" sentence in the app (expo-media-library's `savePhotosPermission`),
 * and asking without it ends the app: until a build carries it, an iPhone
 * keeps "Kopiér" instead. Android saves into its own pictures with no such
 * sentence.
 */
export const canSaveMedia =
  Platform.OS !== "ios" ||
  (Constants.expoConfig?.plugins ?? []).some(
    (p) => Array.isArray(p) && p[0] === "expo-media-library" && typeof (p[1] as { savePhotosPermission?: unknown } | undefined)?.savePhotosPermission === "string",
  );

/** A picture or a video of a message, to save. */
export type SaveItem = { url: string; kind: "image" | "video" };

/** What a message's media are, for the menu's words: pictures, videos, or both. */
export type MediaKind = "image" | "video" | "mixed";

export function mediaKind(items: readonly SaveItem[]): MediaKind {
  const kinds = new Set(items.map((i) => i.kind));
  return kinds.size > 1 ? "mixed" : items[0]?.kind === "video" ? "video" : "image";
}

/**
 * SAVES A MESSAGE'S PICTURES AND VIDEOS TO THE PHONE'S PHOTOS ("Gem billede",
 * "Gem video", "Gem": Thea 2026-11-23/24 — media are saved, not copied). Each is
 * fetched into the cache first — the photo library takes a local file only —
 * saved, and the cached copy is deleted again. Resolves true when all were
 * saved; false when the reader said no to the photo library, or one could not
 * be fetched.
 */
export async function saveMedia(items: readonly SaveItem[]): Promise<boolean> {
  const perm = await MediaLibrary.requestPermissionsAsync(true).catch(() => null);
  if (!perm?.granted) return false;
  for (const [i, { url, kind }] of items.entries()) {
    const src = mediaUrl(url);
    if (!src) return false;
    // The library needs the file's own extension to know what it is.
    const ext = /\.(jpe?g|png|gif|webp|heic|avif|mp4|m4v|mov|webm)(?:$|\?)/i.exec(src)?.[1] ?? (kind === "video" ? "mp4" : "jpg");
    const file = new File(Paths.cache, `theta-save-${Date.now()}-${i}.${ext}`);
    try {
      await File.downloadFileAsync(src, file);
      await MediaLibrary.saveToLibraryAsync(file.uri);
    } catch {
      return false;
    } finally {
      try {
        if (file.exists) file.delete();
      } catch {
        // A copy left in the cache is cleared with the cache.
      }
    }
  }
  return true;
}
