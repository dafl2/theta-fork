import type { Metadata } from "next";
import m from "@/lib/i18n/messages/settingsVerification";

/**
 * Danish on purpose: a link preview is fetched by a crawler with no language
 * cookie, and a static `metadata` keeps this route out of `cookies()`.
 */
const t = m.da;

/**
 * A LAYOUT PURELY TO CARRY METADATA — OSO-619.
 *
 * `page.tsx` here is `"use client"`, and a client component cannot export
 * `metadata`. This route is the one from the report: somebody pasted
 * `/indstillinger/verificering` into a group post to tell members MitID was
 * back up, and the card read "Theta · Find dit fællesskab".
 *
 * IT DESCRIBES THE PAGE, NOT THE VIEWER. Nothing here depends on who is
 * looking or on whether they are verified, which is what makes it safe to
 * publish as static metadata on a page whose CONTENT is personal.
 */
export const metadata: Metadata = {
  title: t.metaTitle,
  description: t.metaDescription,
  openGraph: {
    /**
     * `siteName`, `type` AND `images` ARE NAMED BECAUSE THEY HAVE TO BE.
     * Declaring `openGraph` in a segment REPLACES the resolved parent object
     * wholesale; Next re-adds an image only from that segment's OWN static
     * `opengraph-image` file, and this route has none. Omitting them therefore
     * drops the root `app/opengraph-image.tsx` and `og:site_name`, and unfurls
     * a title-only card with no picture — on exactly the surface this exists to
     * improve. The same trap, and the same fix, as
     * `app/invitationer/link/[token]/page.tsx`.
     */
    title: t.metaOgTitle,
    description: t.metaDescription,
    siteName: "Theta",
    type: "website",
    images: ["/opengraph-image"],
  },
};

export default function VerificeringLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
