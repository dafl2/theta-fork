"use client";

import { useTitle } from "@/lib/hooks/useTitle";
import { Loader } from "@/components/ui/Loading";
import { ABOUT_COLUMN_CLASS } from "./aboutColumn";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/about";

/** The tab title in the reader's language; the page's `metadata` is Danish for crawlers. */
export function AboutTitle() {
  useTitle(useT(m).title);
  return null;
}

/**
 * OM THETA ON ITS WAY — what a tap on a link to it draws at once
 * (`NavigationPending`, 2026-10-23): the page's ground and column, and the
 * loader where its first card will be.
 */
export function AboutLoading() {
  return (
    <div className="min-h-screen bg-ground">
      <div className={ABOUT_COLUMN_CLASS}>
        <Loader />
      </div>
    </div>
  );
}
