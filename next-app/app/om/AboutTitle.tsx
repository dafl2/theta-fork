"use client";

import { useEffect } from "react";
import { useTitle } from "@/lib/hooks/useTitle";
import { CHANGELOG_PATH } from "@/lib/changelogCategories";
import { Loader } from "@/components/ui/Loading";
import { ABOUT_COLUMN_CLASS } from "./aboutColumn";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/about";

/** The tab title in the reader's language; the page's `metadata` is Danish for crawlers. */
export function AboutTitle() {
  useTitle(useT(m).title);
  /* A link to one day of the changelog from before it had its own page
     (`/om#2026-09-08`) goes on to that day there (OSO-1684). A full load,
     not the router: only the browser's own jump to a fragment opens the
     folded "Vis ældre ændringer" an older day sits in. */
  useEffect(() => {
    const forward = () => {
      const day = window.location.hash;
      if (/^#\d{4}-\d{2}-\d{2}$/.test(day)) window.location.replace(`${CHANGELOG_PATH}${day}`);
    };
    forward();
    window.addEventListener("hashchange", forward);
    return () => window.removeEventListener("hashchange", forward);
  }, []);
  return null;
}

/** The changelog's tab title, in the reader's language. */
export function NewsTitle() {
  useTitle(useT(m).news);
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
