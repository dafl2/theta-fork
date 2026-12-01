import type { Metadata } from "next";
import { thetaServerApi } from "@/lib/api/theta-server";
import { getT } from "@/lib/i18n/server";
import m from "@/lib/i18n/messages/invitations";
import PersonalInviteClient from "./PersonalInviteClient";

/**
 * A MEMBER'S PERSONAL INVITATION LINK — OSO-454. The page is
 * `PersonalInviteClient`; this file exists for the card the link makes when
 * it is pasted into Messenger or a text, the reason `../link/[token]/page.tsx`
 * exists, and it follows that file's rules:
 *
 *  · it names only what the public read names — here the inviter's name — and
 *    a dead link falls back to the generic card;
 *  · it points at the root image explicitly, or declaring `openGraph` drops it;
 *  · it is NOINDEX, because the URL is a live credential (it opens a signup
 *    that tells the inviter who came).
 */
const NOINDEX = { index: false, follow: false } as const;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ token: string }>;
}): Promise<Metadata> {
  try {
    const { token } = await params;
    const api = await thetaServerApi();
    const { data, error } = await api.http.GET("/personal-invite-links/token/{token}", {
      params: { path: { token } },
    });
    if (error || !data?.data?.inviter.name) return { robots: NOINDEX };

    const t = await getT(m);
    const name = data.data.inviter.name;
    return {
      robots: NOINDEX,
      title: { absolute: t.invitedToTheta(name) },
      openGraph: {
        // The card is Danish whoever asks (docs/i18n/README.md, link previews).
        title: m.da.invitedToTheta(name),
        description: m.da.personalOgDescription,
        siteName: "Theta",
        type: "website",
        images: ["/opengraph-image"],
      },
      twitter: { card: "summary_large_image" },
    };
  } catch {
    return { robots: NOINDEX };
  }
}

export default function PersonalInvitePage() {
  return <PersonalInviteClient />;
}
