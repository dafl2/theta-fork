"use client";

import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/groupsAdmin2";

/**
 * What the Bot is, under its name on the Bot page (WCAG 2.4.6, Thea
 * 2026-11-27) — the page, its loading view and the group's placeholder for
 * it draw the same line, so nothing moves when the page comes.
 */
export function BotIntro() {
  const t = useT(m);
  return <p className="-mt-2 mb-4 text-sm text-muted-foreground">{t.botIntro}</p>;
}
