import { createContext, useContext, type ReactNode } from "react";
import { cn } from "@/components/ui/cn";

/**
 * A SECTION PAGE'S OWN TITLE — a group's administration, Indstillinger, the
 * site's administration. Beside the menu (lg and up) the page names itself;
 * on a phone the tab row above already does, its tab purple, so the title is
 * there for a screen reader only (Thea, 2026-10-07: "remove page headers on
 * admin pages and Indstillinger pages … the tab row shows the name").
 */
const PHONE_HIDDEN = "max-lg:sr-only";

/**
 * A GROUP'S ADMIN PAGES HAVE NO TAB ROW ON A PHONE ANY MORE (OSO-1167): the
 * overview's list is the way between them, so a page names itself again
 * under its "‹ Administration". Only inside the app is the title left to the
 * app's own header, which already says it. `GroupLayoutClient` sets this for
 * the group's admin pages; the site's administration keeps its tab row.
 */
const TitleOnPhone = createContext(false);
export const AdminTitlesOnPhone = TitleOnPhone.Provider;

/** The class that hides a page's own title where something above already names the page. */
export function useAdminTitleHidden(): string {
  return useContext(TitleOnPhone) ? "max-lg:native-embedded:sr-only" : PHONE_HIDDEN;
}

/**
 * The page's title over its cards — Indstillinger's, and a group's
 * administration pages' (2026-10-23), which have no other heading above them.
 */
export function SectionPageTitle({ as: Heading = "h2", children }: { as?: "h1" | "h2"; children: ReactNode }) {
  return <Heading className={cn("text-xl font-bold text-foreground", useAdminTitleHidden())}>{children}</Heading>;
}

/** For a page-level `h1` drawn some other way (the site's Dashboard, Feedback log). */
export const PHONE_HIDDEN_TITLE = PHONE_HIDDEN;
