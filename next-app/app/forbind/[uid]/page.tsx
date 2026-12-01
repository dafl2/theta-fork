import { ConsentClient } from "./ConsentClient";

/**
 * `/forbind/[uid]` — the consent page of Theta's OIDC provider (contracts §3).
 *
 * A connected app sent the reader to `/oidc/auth`; the provider's interaction
 * route (backend `src/modules/interop/oidc/interactions.ts`) sends them here
 * when it needs their "yes". Signed out, `middleware.ts` sends them to /login
 * and back. Behind `THETA_INTEROP` on the backend: with it off there is no
 * interaction to land here from, and the details read is a 404 ("expired").
 */
export default async function ConnectPage({ params }: { params: Promise<{ uid: string }> }) {
  const { uid } = await params;
  return <ConsentClient uid={uid} />;
}
