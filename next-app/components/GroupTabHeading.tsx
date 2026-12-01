"use client";

import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/cGroupHeader";
import type { Tab } from "./GroupHeader";

/**
 * The tab's name as a heading only a screen reader finds (OSO-1339): the tab
 * row says which tab is chosen, but "next heading" went from the group's h1
 * straight to the cards' h3s, and nothing said where the reader had landed.
 */
export function GroupTabHeading({ tab }: { tab: Tab["label"] }) {
  const t = useT(m);
  return <h2 className="sr-only">{t[tab]}</h2>;
}
