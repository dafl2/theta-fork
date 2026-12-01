import * as Sentry from "@sentry/react-native";
import { requireOptionalNativeModule } from "expo";

/**
 * HDR videos become SDR before upload (OSO-1157) — iOS only; the native half
 * is ios/ThetaVideoModule.swift. Null where there is no native side: Android,
 * the web (`pnpm web`), Expo Go, and builds from before this module, which an
 * OTA update can still reach. Those upload the original, as before.
 */
type ThetaVideo = {
  toSdrIfHdr(uri: string, id: string): Promise<string | null>;
  /** Builds from 1.0.8 on (OSO-1444); older ones, still reached by OTA updates, lack it. */
  copyFromLibrary?(assetId: string, id: string): Promise<string>;
  cancel(id: string): void;
  addListener(event: "onProgress", listener: (e: { id: string; fraction: number }) => void): { remove(): void };
};

const native = requireOptionalNativeModule<ThetaVideo>("ThetaVideo");

/** Whether this build can copy a video out of the Photos library; the DM's recent strip lists videos only then. */
export const COPIES_FROM_LIBRARY = typeof native?.copyFromLibrary === "function";

/** A Photos library id rather than a file: a video picked in the DM's recent strip. */
export const isLibraryAsset = (uri: string) => uri.startsWith("ph://");

/** One native job with its progress events, cancelled by `signal`. */
async function run<T>(mod: ThetaVideo, job: (id: string) => Promise<T>, onProgress?: (fraction: number) => void, signal?: AbortSignal): Promise<T> {
  // An abort event is not replayed to a listener added after it.
  if (signal?.aborted) throw new Error("afbrudt");
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const sub = mod.addListener("onProgress", (e) => {
    if (e.id === id) onProgress?.(e.fraction);
  });
  const abort = () => mod.cancel(id);
  signal?.addEventListener("abort", abort);
  try {
    return await job(id);
  } catch (e) {
    if (signal?.aborted) throw new Error("afbrudt");
    throw e;
  } finally {
    sub.remove();
    signal?.removeEventListener("abort", abort);
  }
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * The file URI of an SDR copy when `uri` is an HDR video, else null. A failed
 * conversion is also null: the original uploads, as it did before. Progress is
 * reported only once the video is known to be HDR. The copy is the caller's to
 * delete.
 */
export async function toSdrIfHdr(uri: string, onProgress?: (fraction: number) => void, signal?: AbortSignal): Promise<string | null> {
  if (!native) return null;
  try {
    return await run(native, (id) => native.toSdrIfHdr(uri, id), onProgress, signal);
  } catch (e) {
    if (signal?.aborted) throw e;
    // The HDR original goes instead — the bug this module exists for — so
    // count how often (backgrounded mid-export is the likely cause).
    Sentry.captureMessage(`[video] HDR to SDR failed: ${message(e)}`, "warning");
    return null;
  }
}

/**
 * The file URI of a copy the app owns of a Photos library video (`ph://…`,
 * OSO-1444): fetched from iCloud when it is not on the phone, and SDR when it
 * was HDR, in one export, so it needs no `toSdrIfHdr`. There is no original
 * to fall back on, so a failure throws. The copy is the caller's to delete.
 */
export async function copyFromLibrary(assetId: string, onProgress?: (fraction: number) => void, signal?: AbortSignal): Promise<string> {
  if (!native || !COPIES_FROM_LIBRARY) throw new Error("copyFromLibrary: not in this build");
  try {
    return await run(native, (id) => native.copyFromLibrary!(assetId, id), onProgress, signal);
  } catch (e) {
    if (!signal?.aborted) Sentry.captureMessage(`[video] library copy failed: ${message(e)}`, "warning");
    throw e;
  }
}
