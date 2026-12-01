import Constants from "expo-constants";
import { Platform } from "react-native";

import { THETA_URL } from "../config";

/**
 * The app's own line to `/api/v1`, authenticated with the session token as a
 * bearer (D6: `POST /sessions` hands the same session out as the `_t` cookie
 * AND as a token; a request may present either — see `carrierToken` in
 * backend/src/auth/session.ts). No WebView is involved.
 */

export const API_BASE = `${THETA_URL}/api/v1`;

/** Shown in "Mine aktive logins" on the web, so the app's session is recognisable. */
const USER_AGENT = `Theta-app/${Constants.expoConfig?.version ?? "0"} (${Platform.OS} ${Platform.Version})`;

export type HttpResult = { status: number; body: unknown };

export async function apiFetch(
  path: string,
  init: { method?: string; body?: unknown; token?: string | null; headers?: Record<string, string>; signal?: AbortSignal } = {},
): Promise<HttpResult> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "User-Agent": USER_AGENT,
    // Mutations must name their client (backend/src/http/client-header.ts). A
    // bearer request does not strictly need it; sending it keeps one rule.
    "X-Theta-Client": "theta-mobile/1",
    ...init.headers,
  };
  if (init.token) headers.Authorization = `Bearer ${init.token}`;
  if (init.body !== undefined) headers["Content-Type"] = "application/json";
  try {
    const res = await fetch(API_BASE + path, {
      method: init.method ?? "GET",
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: init.signal,
    });
    const text = await res.text();
    let body: unknown = null;
    if (text) {
      try {
        body = JSON.parse(text);
      } catch {
        body = text;
      }
    }
    return { status: res.status, body };
  } catch (e) {
    return { status: 0, body: String(e) };
  }
}

/** `{ error: { code } }` → the code, for mapping to a Danish message. */
export function errorCode(body: unknown): string | null {
  const code = (body as { error?: { code?: unknown } } | null)?.error?.code;
  return typeof code === "string" ? code : null;
}

/**
 * Multipart upload with progress. `fetch` in React Native reports no upload
 * progress, `XMLHttpRequest` does; and a `{ uri, name, type }` part streams the
 * file from disk, so nothing is read into JS memory.
 */
export function uploadFile(
  path: string,
  file: { uri: string; name: string; type: string },
  fields: Record<string, string>,
  opts: { token: string | null; idempotencyKey: string; onProgress?: (f: number) => void; signal?: AbortSignal },
): Promise<HttpResult> {
  return new Promise((resolve) => {
    // Removed before it started: nothing to send.
    if (opts.signal?.aborted) return resolve({ status: 0, body: "afbrudt" });
    const form = new FormData();
    // React Native's FormData takes a file part as { uri, name, type }.
    form.append("file", { uri: file.uri, name: file.name, type: file.type } as unknown as Blob);
    for (const [k, v] of Object.entries(fields)) form.append(k, v);
    const xhr = new XMLHttpRequest();
    xhr.open("POST", API_BASE + path);
    xhr.setRequestHeader("Accept", "application/json");
    xhr.setRequestHeader("User-Agent", USER_AGENT);
    xhr.setRequestHeader("X-Theta-Client", "theta-mobile/1");
    xhr.setRequestHeader("Idempotency-Key", opts.idempotencyKey);
    if (opts.token) xhr.setRequestHeader("Authorization", `Bearer ${opts.token}`);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) opts.onProgress?.(e.loaded / e.total);
    };
    xhr.onload = () => {
      let body: unknown = null;
      try {
        body = xhr.responseText ? JSON.parse(xhr.responseText) : null;
      } catch {
        body = xhr.responseText;
      }
      resolve({ status: xhr.status, body });
    };
    xhr.onerror = () => resolve({ status: 0, body: "network error" });
    xhr.onabort = () => resolve({ status: 0, body: "afbrudt" });
    opts.signal?.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(form);
  });
}
