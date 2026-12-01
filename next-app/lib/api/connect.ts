/**
 * THE CONSENT PAGE'S TRANSPORT — `/forbind/[uid]` talking to Theta's OIDC
 * provider (backend `src/modules/interop/oidc/interactions.ts`).
 *
 * Not `/api/v1` and so not the generated client: the interaction endpoints
 * live under `/oidc/interaction/:uid`, because that is the path oidc-provider
 * scopes its interaction cookie to, and the cookie is how the backend knows
 * which sign-in request this browser is in the middle of. They answer in the
 * `/api/v1` error shape, and the two POSTs are cookie-authenticated
 * mutations, so they carry `X-Theta-Client` like every other (D6).
 */

/** Same value the generated client sends (lib/api/theta.ts). */
const CLIENT_ID = "theta-web/0.8.0";

export interface ConsentDetails {
  /** `continue`: not a consent step for this person — hand the browser back to the provider. */
  next: "consent" | "continue";
  app?: { name: string; description: string | null; logoUrl: string | null };
  scopes?: { scope: string; label: string }[];
  user?: { name: string; avatarUrl: string };
}

export class ConnectError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ConnectError";
  }
}

/** Where the provider expects the browser for interaction `uid` (a full navigation). */
export function interactionUrl(uid: string): string {
  return `/oidc/interaction/${encodeURIComponent(uid)}`;
}

async function call<T>(path: string, method: "GET" | "POST"): Promise<T> {
  // Late-bound, as in lib/api/theta.ts, so a test's interceptor sees it.
  const res = await globalThis.fetch(path, {
    method,
    credentials: "same-origin",
    cache: "no-store",
    headers: { accept: "application/json", ...(method === "POST" ? { "x-theta-client": CLIENT_ID } : {}) },
  });
  const body = (await res.json().catch(() => null)) as
    | (T & { error?: { message?: string } })
    | null;
  if (!res.ok) throw new ConnectError(res.status, body?.error?.message ?? res.statusText);
  return body as T;
}

/** Which app a sign-in is for — the login page's question, asked before anyone is signed in. */
export function fetchConnectingApp(uid: string): Promise<{ app: NonNullable<ConsentDetails["app"]> }> {
  return call(`${interactionUrl(uid)}/app`, "GET");
}

export function fetchConsentDetails(uid: string): Promise<ConsentDetails> {
  return call(`${interactionUrl(uid)}/details`, "GET");
}

/** "Tillad" (`confirm`) or "Afvis" (`abort`); the answer is where the browser goes next. */
export function answerConsent(uid: string, answer: "confirm" | "abort"): Promise<{ redirectTo: string }> {
  return call(`${interactionUrl(uid)}/${answer}`, "POST");
}

/**
 * Leave the app for the provider or the connected app: a FULL navigation,
 * never the router — the next stop is a backend redirect, not a Next page.
 */
export function leaveTo(url: string): void {
  window.location.assign(url);
}
