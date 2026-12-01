import { assetLinks, PER_HOST, requestHost, siteWorld } from "@/lib/appLinks";

/** Android's half of the app link handshake (lib/appLinks.ts). */
// Per host: each world shares its saved logins with its own apps only.
export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return Response.json(assetLinks(siteWorld(requestHost(request))), { headers: PER_HOST });
}
