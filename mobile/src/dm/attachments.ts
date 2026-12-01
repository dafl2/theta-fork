import * as DocumentPicker from "expo-document-picker";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import { useRef, useState } from "react";
import { Image as RNImage, Platform } from "react-native";

import { altTextInput } from "../../../next-app/lib/altText";
import { storedAsImage } from "../../../next-app/lib/imageKind";
import type { LocalFile, UploadPhase } from "./transport";

/** A picked file on its way into a message. */
export type Draft = LocalFile & {
  key: string;
  isImage: boolean;
  /** A video goes to Bunny (src/dm/video.ts) and holds its message back until transcoded. */
  isVideo: boolean;
  /** Seconds, for the tile's badge. */
  duration: number | null;
  progress: number;
  /** What the upload is doing; unset until it says (OSO-1473). */
  phase?: UploadPhase;
  uploadId: number | null;
  failed: boolean;
  /** A picture's pixel size where the picker knows it: its message is drawn at its own shape while it sends (OSO-1447). */
  size?: { width: number; height: number };
  /** What the picture or video shows, in the member's words (OSO-1339); empty for none. */
  altText?: string;
  /** What the server filed it as, for one already on a post being edited (`attachmentDraft`). */
  kind?: string;
  /** Typed in: only then is `altText` sent, so an untouched one is kept (`altTextInput`). */
  altEdited?: boolean;
};

/** One attachment as a write sends it: the upload, and a picture's description (OSO-1339). */
export type AttachmentInput = { uploadId: number; altText?: string | null };

/**
 * The uploaded drafts as a write sends them, in tray order, each picture's
 * description only when it was typed in (`altTextInput`, shared with the web's
 * `useAttachments().uploadIds`).
 */
export function attachmentInputs(drafts: readonly Draft[]): AttachmentInput[] {
  return drafts.flatMap((d) =>
    d.uploadId === null ? [] : [{ uploadId: d.uploadId, ...altTextInput({ describable: describedKind(d) !== null, altText: d.altText, edited: d.altEdited }) }],
  );
}

/**
 * Which description a draft takes (OSO-1339), or none: a picture's, or a
 * video's — a new one (`isVideo`), or one already on a post being edited,
 * which carries the server's `kind`.
 */
export function describedKind(d: Pick<Draft, "isImage" | "isVideo" | "type" | "kind">): "image" | "video" | null {
  if (d.kind) return d.kind === "image" || d.kind === "video" ? d.kind : null;
  if (d.isImage) return "image";
  return d.isVideo || d.type.startsWith("video/") ? "video" : null;
}

/** Photos wider or taller than this are scaled down before they leave the phone. */
const MAX_EDGE = 2048;
/** How many files one message carries. */
export const MAX_ATTACHMENTS = 10;

let seq = 0;
const draft = (f: LocalFile, isImage: boolean, video: { duration: number | null } | null = null): Draft => ({
  ...f,
  key: `d${++seq}`,
  // A picture only when the server will file it as one (`storedAsImage`,
  // OSO-1339): otherwise it is a file on the post, with no description field.
  isImage: isImage && storedAsImage(f.name, f.type),
  isVideo: !!video,
  duration: video?.duration ?? null,
  progress: 0,
  uploadId: null,
  failed: false,
});

const VIDEO_MIME: Record<string, string> = { mov: "video/quicktime", mp4: "video/mp4", m4v: "video/x-m4v", webm: "video/webm" };

/** A picked video as it is: no re-encoding on the phone, Bunny transcodes. */
function videoDraft(a: { uri: string; fileName?: string | null; mimeType?: string | null; duration?: number | null }, durationSeconds: number | null): Draft {
  const name = a.fileName ?? a.uri.split("/").pop() ?? `video-${Date.now()}.mov`;
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  return draft({ uri: a.uri, name, type: a.mimeType ?? VIDEO_MIME[ext] ?? "video/mp4" }, false, { duration: durationSeconds });
}

/** ImagePicker reports a video's duration in milliseconds. */
const pickerAsset = async (a: ImagePicker.ImagePickerAsset): Promise<Draft> =>
  a.type === "video" ? videoDraft(a, a.duration ? a.duration / 1000 : null) : { ...draft(await shrink(a), true), size: { width: a.width, height: a.height } };

/**
 * A photo straight from the camera is 12 MP; the server would scale it anyway
 * (it serves covers at 2048), so doing it here saves the upload.
 */
type Photo = Pick<ImagePicker.ImagePickerAsset, "uri" | "width" | "height"> & { mimeType?: string | null; fileName?: string | null };

async function shrink(asset: Photo): Promise<LocalFile> {
  const name = (asset.fileName ?? `billede-${Date.now()}.jpg`).replace(/\.(heic|heif|png)$/i, ".jpg");
  if (Math.max(asset.width, asset.height) <= MAX_EDGE && asset.mimeType === "image/jpeg") {
    return { uri: asset.uri, name, type: "image/jpeg" };
  }
  try {
    const ctx = ImageManipulator.manipulate(asset.uri);
    if (Math.max(asset.width, asset.height) > MAX_EDGE) {
      ctx.resize(asset.width >= asset.height ? { width: MAX_EDGE, height: null } : { width: null, height: MAX_EDGE });
    }
    const image = await ctx.renderAsync();
    const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.85 });
    return { uri: saved.uri, name, type: "image/jpeg" };
  } catch {
    return { uri: asset.uri, name: asset.fileName ?? name, type: asset.mimeType ?? "image/jpeg" };
  }
}

/**
 * A pick that rejected (a cancel resolves empty): did iOS fail to fetch an
 * asset that lives in iCloud? PHPhotosErrorDomain 3164 (OSO-1481).
 */
export const iCloudFetchFailed = (e: unknown): boolean => /PHPhotosErrorDomain\D*3164\b/.test(e instanceof Error ? e.message : String(e));

/**
 * Picks still on their way (iOS copies a video out of Photos or iCloud first),
 * each a tile with a ✕: a pick that never settles must not hold the composer
 * (OSO-1481). `end` takes one away; it says whether the pick still counted,
 * so a pick dropped with ✕ is ignored when it resolves late.
 */
export function usePendingPicks() {
  const live = useRef(new Set<number>());
  const last = useRef(0);
  const [pending, setPending] = useState<number[]>([]);
  const start = () => {
    const id = ++last.current;
    live.current.add(id);
    setPending((p) => [...p, id]);
    return id;
  };
  const end = (id: number) => {
    setPending((p) => p.filter((x) => x !== id));
    return live.current.delete(id);
  };
  return { pending, start, end };
}

/** Photos and videos from the gallery (the system picker: no library permission on Android); `photosOnly` for feedback, which takes no video. */
export async function pickPhotos(limit: number, photosOnly = false): Promise<Draft[]> {
  const res = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: photosOnly ? ["images"] : ["images", "videos"],
    allowsMultipleSelection: true,
    selectionLimit: limit,
    quality: 1,
    // iOS would otherwise transcode a video before handing it over — slow,
    // and pointless: Bunny transcodes anyway.
    preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Current,
    // A video only in iCloud: without this iOS may not download it and the pick fails with 3164 (OSO-1481).
    shouldDownloadFromNetwork: true,
  });
  if (res.canceled) return [];
  return Promise.all(res.assets.map(pickerAsset));
}

export async function takePhoto(): Promise<Draft[]> {
  const perm = await ImagePicker.requestCameraPermissionsAsync();
  if (!perm.granted) return [];
  // iOS's camera switches between photo and video itself; Android's intent
  // is one or the other, and a photo is what people reach for.
  const res = await ImagePicker.launchCameraAsync({ mediaTypes: Platform.OS === "ios" ? ["images", "videos"] : ["images"], quality: 1 });
  if (res.canceled) return [];
  return [await pickerAsset(res.assets[0])];
}

const MIME_BY_EXT: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", heic: "image/heic", heif: "image/heif", gif: "image/gif", webp: "image/webp" };

/** A photo or video from the attach panel's recent strip (the media library, not a picker). */
export async function draftFromLibrary(photo: { uri: string; width: number; height: number; filename: string; duration: number | null; isVideo: boolean }): Promise<Draft> {
  if (photo.isVideo) return videoDraft({ uri: photo.uri, fileName: photo.filename }, photo.duration);
  const ext = photo.filename.split(".").pop()?.toLowerCase() ?? "";
  return { ...draft(await shrink({ uri: photo.uri, width: photo.width, height: photo.height, fileName: photo.filename, mimeType: MIME_BY_EXT[ext] ?? null }), true), size: { width: photo.width, height: photo.height } };
}

/**
 * A GIF, sticker or picture from the keyboard or a paste (src/dm/KeyboardMedia.tsx),
 * as it came: `shrink` would make a GIF one JPEG frame and a sticker's
 * see-through ground black. HEIC, an iOS sticker's or Genmoji's format, becomes
 * PNG, as the server would make it a JPEG.
 */
export async function draftFromKeyboard(uri: string): Promise<Draft> {
  const name = uri.split("/").pop() || `billede-${Date.now()}.png`;
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  if (ext !== "heic" && ext !== "heif") return draft({ uri, name, type: MIME_BY_EXT[ext] ?? "image/png" }, true);
  try {
    let image = await ImageManipulator.manipulate(uri).renderAsync();
    if (Math.max(image.width, image.height) > MAX_EDGE) {
      image = await ImageManipulator.manipulate(uri).resize(image.width >= image.height ? { width: MAX_EDGE, height: null } : { width: null, height: MAX_EDGE }).renderAsync();
    }
    const saved = await image.saveAsync({ format: SaveFormat.PNG });
    return draft({ uri: saved.uri, name: name.replace(/\.hei[cf]$/i, ".png"), type: "image/png" }, true);
  } catch {
    return draft({ uri, name, type: MIME_BY_EXT[ext] }, true);
  }
}

/** A picture's pixel size, or null where the phone cannot read it. */
const imageSize = (uri: string) =>
  new Promise<{ width: number; height: number } | null>((resolve) =>
    RNImage.getSize(
      uri,
      (width, height) => resolve(width > 0 && height > 0 ? { width, height } : null),
      () => resolve(null),
    ),
  );

/**
 * Pictures and videos shared to Theta from another app (OSO-1585,
 * expo-sharing, src/share/incoming.ts), as a pick from the gallery would come: a photo scaled
 * down and made a JPEG, a video as it is. A GIF or WebP goes as it came, as
 * one from the keyboard does: `shrink` would make it one still frame.
 */
export async function draftsFromShared(files: readonly { uri: string; name: string; type: string }[]): Promise<Draft[]> {
  return Promise.all(
    files.map(async (f) => {
      if (f.type.startsWith("video/")) return videoDraft({ uri: f.uri, fileName: f.name, mimeType: f.type }, null);
      if (f.type === "image/gif" || f.type === "image/webp") return draft({ uri: f.uri, name: f.name, type: f.type }, true);
      const size = await imageSize(f.uri);
      const file = await shrink({ uri: f.uri, width: size?.width ?? 0, height: size?.height ?? 0, fileName: f.name, mimeType: f.type });
      return size ? { ...draft(file, true), size } : draft(file, true);
    }),
  );
}

export async function pickFiles(): Promise<Draft[]> {
  const res = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true });
  if (res.canceled) return [];
  return res.assets.map((a) =>
    (a.mimeType ?? "").startsWith("video/")
      ? videoDraft({ uri: a.uri, fileName: a.name, mimeType: a.mimeType }, null)
      : draft({ uri: a.uri, name: a.name, type: a.mimeType ?? "application/octet-stream" }, (a.mimeType ?? "").startsWith("image/")),
  );
}
