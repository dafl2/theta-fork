import type { GroupFeedSort } from "@theta/api-client";

/**
 * THE SORT A GROUP FEED STARTS IN, in a module with no directive on it.
 *
 * It is needed in two places that cannot import from each other:
 * `app/grupper/[slug]/(diskussion)/page.tsx` reads the first page on the SERVER and must
 * know which sort to ask for, and `GroupFeedClient` is `"use client"` and uses
 * it as the initial value of the `useState` that owns the sort. Putting it in
 * either one breaks the other — a client component importing the page would
 * drag `next/headers` into the browser bundle, and a server component cannot
 * call into a `"use client"` module at all.
 *
 * (That second half is the constraint `lib/api/query-keys.ts` claimed and did
 * not have — it was created for a draft that passed keys to the server, and the
 * shipped design passes props, so it was deleted. This one is real: both
 * importers exist, in this commit.)
 *
 * WHY IT MATTERS THAT THERE IS ONLY ONE. The seed is applied only when the
 * rendered sort still equals the sort the server read, and that comparison is
 * worthless if the two sides spell the default separately. Two spellings that
 * happen to agree today would put the wrong posts under the right cache key the
 * day one of them changed — silently, and only for the reader who touched the
 * sort control.
 */
export const DEFAULT_GROUP_FEED_SORT: GroupFeedSort = "newest";
