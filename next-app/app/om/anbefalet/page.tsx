import type { Metadata } from "next";
import m from "@/lib/i18n/messages/recommended";
import { RecommendedExplainer } from "./RecommendedExplainer";

/** Danish, always: a crawler sends no language cookie (the same choice as /om). */
export const metadata: Metadata = {
  title: m.da.title,
  description: m.da.intro,
};

/**
 * "SÅDAN VIRKER ANBEFALET" (OSO-1430), linked from Udforsk grupper's order
 * menu, web and app. Under /om rather than /grupper, where a group's slug
 * could take the address. Public, like the rest of /om.
 */
export default function RecommendedPage() {
  return (
    <div className="min-h-screen bg-ground">
      <RecommendedExplainer />
    </div>
  );
}
