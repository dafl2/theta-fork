import * as MediaLibrary from "expo-media-library";
import { useEffect, useState } from "react";
import { Platform } from "react-native";

import { COPIES_FROM_LIBRARY } from "../../modules/theta-video";

/** A photo in the strip: shown from the library, read only when it is picked. */
export type RecentPhoto = {
  id: string;
  preview: string;
  isVideo: boolean;
  /** Seconds, videos only. */
  duration: number | null;
  load: () => Promise<{ uri: string; width: number; height: number; filename: string; duration: number | null; isVideo: boolean }>;
};

export type Access = "unknown" | "ask" | "granted" | "limited" | "denied";

/**
 * The recent-photos strip reads the photo library, so it is iOS only: on
 * Android that takes READ_MEDIA_IMAGES, which Play reserves for gallery-type
 * apps — there the buttons (the system photo picker) are the way in.
 */
export const STRIP = Platform.OS === "ios";

/** The newest photos in the library, once the reader has let us look. */
export function useRecentPhotos(open: boolean) {
  const [access, setAccess] = useState<Access>("unknown");
  const [photos, setPhotos] = useState<RecentPhoto[]>([]);
  // Bumped after a permission prompt, so the strip loads what it may now see.
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!STRIP || !open) return;
    let live = true;
    (async () => {
      const perm = await MediaLibrary.getPermissionsAsync(false, ["photo"]);
      const a: Access = perm.granted ? (perm.accessPrivileges === "limited" ? "limited" : "granted") : perm.canAskAgain ? "ask" : "denied";
      if (!live) return;
      setAccess(a);
      if (a !== "granted" && a !== "limited") return;
      // Videos only where the app copies them out of the library natively
      // (OSO-1444, builds from 1.0.8): a video's getUri() is its file in the
      // Photos library, which the app may not open once the path reaches JS,
      // so its upload failed (OSO-1440). Older builds, which an OTA update
      // still reaches, list photos only; the system picker takes their videos.
      const assets = await new MediaLibrary.Query()
        .within(MediaLibrary.AssetField.MEDIA_TYPE, COPIES_FROM_LIBRARY ? [MediaLibrary.MediaType.IMAGE, MediaLibrary.MediaType.VIDEO] : [MediaLibrary.MediaType.IMAGE])
        .orderBy({ key: MediaLibrary.AssetField.CREATION_TIME, ascending: false })
        .limit(40)
        .exe();
      if (!live) return;
      // Only the cheap fields for the tiles (media type, length). getInfo()
      // resolves the file's location, which can mean fetching an iCloud
      // original: that waits until a tile is actually picked.
      const kinds = await Promise.all(
        assets.map(async (asset) => {
          const type = await asset.getMediaType().catch(() => null);
          const ms = type === MediaLibrary.MediaType.VIDEO ? await asset.getDuration().catch(() => null) : null;
          return { isVideo: type === MediaLibrary.MediaType.VIDEO, duration: ms ? ms / 1000 : null };
        }),
      );
      if (!live) return;
      setPhotos(
        assets.map((asset, i) => {
          const ph = asset.id.startsWith("ph://") ? asset.id : `ph://${asset.id}`;
          return {
            id: asset.id,
            preview: ph,
            ...kinds[i],
            load: async () => {
              // The picked item's own answer decides photo or video, not the tile's guess.
              if ((await asset.getMediaType()) === MediaLibrary.MediaType.VIDEO) {
                // The library id, not a file: the upload copies the clip out
                // (transport.ts), with progress and a cancel. getInfo() would
                // fetch it from iCloud here, unseen, for a path the app may not open.
                const [filename, width, height, ms] = await Promise.all([asset.getFilename(), asset.getWidth(), asset.getHeight(), asset.getDuration()]);
                // Milliseconds from the library (as from ImagePicker); seconds here.
                return { uri: ph, width, height, filename, duration: ms ? ms / 1000 : null, isVideo: true };
              }
              const info = await asset.getInfo();
              return { uri: await asset.getUri(), width: info.width, height: info.height, filename: info.filename, duration: null, isVideo: false };
            },
          };
        }),
      );
    })().catch(() => {});
    return () => {
      live = false;
    };
  }, [open, reload]);

  // "Vælg flere billeder" returns as soon as iOS shows its picker; what the
  // reader then picks arrives as a library change.
  useEffect(() => {
    if (!STRIP || !open) return;
    const sub = MediaLibrary.addListener(() => setReload((n) => n + 1));
    return () => sub.remove();
  }, [open]);

  const request = async () => {
    await MediaLibrary.requestPermissionsAsync(false, ["photo"]).catch(() => null);
    setReload((n) => n + 1);
  };
  const more = () =>
    MediaLibrary.presentPermissionsPicker(["photo"])
      .then(() => setReload((n) => n + 1))
      .catch(() => {});

  return { access, photos, request, more };
}
