import type { MyVerification, VerificationProviderRef } from "@theta/api-client";
import { dataOf, thetaApi, unwrapV1 } from "./theta";

/**
 * EXTERNAL VERIFICATION (contracts §6) — a membership confirmed by another
 * organisation's sign-in. The two reads and the one write go through the
 * generated client; starting a verification is a NAVIGATION, not a call —
 * the browser has to go to the provider and come back — so it is an href.
 *
 * Behind `THETA_INTEROP` on the backend: with it off every path here is a
 * 404, which the hooks read as "no providers" and the UI then never shows.
 */

export function fetchVerificationProviders(): Promise<VerificationProviderRef[]> {
  return thetaApi.http.GET("/verification-providers", {}).then((r) => dataOf<VerificationProviderRef[]>(r));
}

export function fetchMyVerifications(): Promise<MyVerification[]> {
  return thetaApi.http.GET("/me/verifications", {}).then((r) => dataOf<MyVerification[]>(r));
}

export async function removeVerification(slug: string): Promise<void> {
  unwrapV1<null>(await thetaApi.http.DELETE("/me/verifications/{slug}", { params: { path: { slug } } }));
}

/**
 * Where "Bekræft …" / "Bliv medlem af …" go: the backend 302s on to the
 * provider, which sends the person back to `returnTo` with `?verificeret=`.
 */
export function verificationStartHref(slug: string, returnTo: string, signup = false): string {
  const q = new URLSearchParams({ returnTo });
  if (signup) q.set("signup", "1");
  return `/api/v1/me/verifications/${encodeURIComponent(slug)}/start?${q}`;
}
