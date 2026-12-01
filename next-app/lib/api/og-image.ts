import { readFileSync } from "fs";
import { join } from "path";
import { BACKEND_URL } from "@/lib/backend-url";

/** The link-preview pictures' shared plumbing (`opengraph-image.tsx` files). */

/** A font from `public/fonts`, or `null` so the picture still draws without it. */
export function loadFont(filename: string): ArrayBuffer | null {
  try {
    const buf = readFileSync(join(process.cwd(), "public/fonts", filename));
    const ab = new ArrayBuffer(buf.byteLength);
    new Uint8Array(ab).set(buf);
    return ab;
  } catch {
    return null;
  }
}

/** A file from `public/` as a data URI, or `null`. */
export function publicFileDataUri(filename: string, type: string): string | null {
  try {
    const buf = readFileSync(join(process.cwd(), "public", filename));
    return `data:${type};base64,${buf.toString("base64")}`;
  } catch {
    return null;
  }
}

/**
 * A backend image, fetched HERE and handed over as a data URI. Next 16.4's
 * `ImageResponse` refuses to fetch from a host that is `localhost` or ends in
 * `.local` (its SSRF guard), and the backend is one of those everywhere: the
 * `*.svc.cluster.local` service in Kubernetes, localhost in dev. Every group
 * with a cover failed its link preview with "failed to pipe response"
 * (Sentry THETA-APP-10). A data URI never reaches the guard.
 *
 * Takes the API's own `/api/v1/...` path. `null` when the fetch fails or
 * stalls, so the card draws without the picture instead of not at all.
 */
const DRAWABLE = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

export async function backendImageDataUri(path: string): Promise<string | null> {
  try {
    const res = await fetch(`${BACKEND_URL}${path}`, { signal: AbortSignal.timeout(4000) });
    if (!res.ok) return null;
    // ONLY WHAT SATORI CAN SIZE. The backend keeps AVIF uploads as AVIF, and
    // Satori throws on one mid-stream: a 200 with a broken body, so no card at
    // all. Anything else is `null`, and the tile or the initials draw instead.
    const type = (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    if (!DRAWABLE.has(type)) return null;
    const data = Buffer.from(await res.arrayBuffer()).toString("base64");
    return `data:${type};base64,${data}`;
  } catch {
    return null;
  }
}
