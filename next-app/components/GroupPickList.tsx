"use client";

import Link from "next/link";
import type { Group } from "@theta/api-client";
import { GroupPicture } from "@/components/GroupInitial";

const ROW =
  "flex w-full min-h-11 items-center gap-3 rounded-lg px-3 py-1.5 text-left text-sm font-medium text-foreground transition-colors hover:bg-surface-2 active:bg-surface-2 outline-none focus-visible:bg-surface-2 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

/**
 * THE GROUPS TO SHARE INTO, one row per group: "Del i en gruppe" under a post
 * and the news experiment's share dialog. Each row is the group's picture, its
 * name and a "›", so it reads as a place to go, not a line of text (OSO-1154).
 * Pass `href` for a row that is a link, `onPick` for one that runs code first.
 */
export function GroupPickList({
  groups,
  ...pick
}: { groups: Group[] } & ({ href: (g: Group) => string } | { onPick: (g: Group) => void })) {
  return (
    <ul className="space-y-0.5">
      {groups.map((g) => {
        const inner = (
          <>
            <GroupPicture id={g.id} name={g.name} src={g.coverSquareUrl2x ?? g.coverImageUrl} />
            <span className="min-w-0 flex-1 truncate">{g.name}</span>
            <svg
              aria-hidden
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="shrink-0 text-subtle-foreground"
            >
              <polyline points="9 18 15 12 9 6" />
            </svg>
          </>
        );
        return (
          <li key={g.id}>
            {"href" in pick ? (
              <Link href={pick.href(g)} className={ROW}>
                {inner}
              </Link>
            ) : (
              <button type="button" onClick={() => pick.onPick(g)} className={ROW}>
                {inner}
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
