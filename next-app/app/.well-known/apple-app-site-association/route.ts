import { appleAppSiteAssociation, PER_HOST, requestHost, siteWorld } from "@/lib/appLinks";

/** iOS's half of the app link handshake (lib/appLinks.ts). No extension, JSON, never a redirect. */
// Per host: each world shares its saved logins with its own apps only.
export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return Response.json(appleAppSiteAssociation(siteWorld(requestHost(request))), { headers: PER_HOST });
}
