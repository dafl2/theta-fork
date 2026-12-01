import { router } from "expo-router";

import { addToDraft } from "../comments/drafts";
import { gateBlocks } from "../verification/gate";

/** What the post composer opens on: a new post in a group, or an existing post. */
export type ComposerTarget = { mode: "create"; slug: string; text?: string } | { mode: "edit"; slug: string; postId: number };

let lastOpen = 0;

/**
 * THE ONE WAY A SCREEN OPENS THE POST COMPOSER (app/skriv.tsx,
 * src/compose/PostComposer.tsx), a full-screen modal over whatever is on
 * screen (spec 2026-09-25 §2.8). Once the post is saved the composer closes
 * itself and refreshes what shows the post — the caller does nothing. A plain
 * function: it needs no screen context.
 */
export function openComposer(target: ComposerTarget) {
  // Read-only until verified (OSO-1577): the sheet, before anything is typed.
  if (gateBlocks()) return;
  // A double tap on "Lav et nyt opslag i gruppen" would present two composers.
  if (Date.now() - lastOpen < 1000) return;
  lastOpen = Date.now();
  // `text` — a shared post's link, "Del i en gruppe" (OSO-929) — goes in
  // through the group's DRAFT, which is what the composer opens on with the caret at its end.
  if (target.mode === "create" && target.text) addToDraft(`post:${target.slug}`, target.text);
  const edit = target.mode === "edit" ? `&postId=${target.postId}` : "";
  router.push(`/skriv?slug=${encodeURIComponent(target.slug)}${edit}` as never);
}
