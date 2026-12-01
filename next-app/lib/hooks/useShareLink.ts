"use client";

import { useCopyToClipboard } from "./useCopyToClipboard";

/**
 * SHARE A LINK THE WAY THE DEVICE DOES: the phone's own share sheet where
 * there is one, else onto the clipboard (`status` then says how it went).
 * The routine behind `ShareButton` ("Del link til gruppe", an event's Del).
 */
export function useShareLink() {
  const { status, copy } = useCopyToClipboard();

  const share = async (url: string, title: string) => {
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ title, url });
        return;
      } catch (error) {
        /**
         * Backed out of the sheet: they have already answered.
         *
         * DUCK-TYPED ON `name`, NOT `instanceof Error`. `navigator.share`
         * rejects with a `DOMException`, whose prototype chain reaches
         * `Error.prototype` on current engines but NOT on WebKit before 14.1
         * — and an in-app browser's wrapper may rethrow a plain object with
         * the same `name`. Every one of those failed the instance test and
         * fell through to the clipboard, relabelling the button
         * "Link kopieret!" over a sheet the user had just declined.
         */
        if ((error as { name?: string })?.name === "AbortError") return;
      }
    }
    await copy(url);
  };

  return { status, share };
}
