"use client";

import { useState } from "react";
import { Avatar } from "@/components/ui/Avatar";
import {
  useBlockedUsers,
  useUnblockUser,
} from "@/lib/hooks/useMessageRequests";
import { personNameIn } from "./participants";
import { useLocale, useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/dms";
import mc from "@/lib/i18n/messages/common";

/**
 * Recovery path for a block.
 *
 * Blocks are silent by design — a blocked sender gets no error and no signal —
 * so without this section, blocking the wrong person would be unrecoverable and
 * invisible. Collapsed and hidden entirely when nobody is blocked.
 */
export function BlockedUsers() {
  const { data, fetchNextPage, hasNextPage, isFetchingNextPage } =
    useBlockedUsers();
  const unblock = useUnblockUser();
  const t = useT(m);
  const tc = useT(mc);
  const personName = personNameIn(useLocale());
  const [error, setError] = useState<string | null>(null);

  const blocked = data?.blocked ?? [];
  if (blocked.length === 0) return null;

  async function handleUnblock(userId: number) {
    setError(null);
    try {
      await unblock.mutateAsync(userId);
    } catch {
      setError(t.unblockFailed);
    }
  }

  return (
    <details className="mt-6 rounded-card border border-border bg-surface p-4">
      {/* The count is what is LISTED, not a total: §1.3 does not put a total
          on a collection, and claiming one from the first cursor page would be
          a number the server never said. */}
      <summary className="text-sm font-medium text-foreground cursor-pointer">
        {t.blockedPeople(blocked.length, !!hasNextPage)}
      </summary>

      <div className="divide-y divide-muted mt-3">
        {blocked.map(({ user }) => {
          const name = personName(user);
          return (
            <div key={user.id} className="flex items-center gap-3 py-2">
              <Avatar url={user.avatar.small} name={name} size="sm" />
              <span className="flex-1 min-w-0 text-sm text-foreground truncate">
                {name}
              </span>
              <button
                type="button"
                onClick={() => handleUnblock(user.id)}
                disabled={unblock.isPending}
                className="text-sm font-medium text-primary hover:underline disabled:opacity-50"
              >
                {t.unblock}
              </button>
            </div>
          );
        })}
      </div>

      {hasNextPage && (
        <button
          type="button"
          onClick={() => fetchNextPage()}
          disabled={isFetchingNextPage}
          className="mt-2 text-sm font-medium text-primary hover:underline disabled:opacity-50"
        >
          {isFetchingNextPage ? t.fetching : tc.showMore}
        </button>
      )}

      {error && (
        <p className="text-xs text-destructive mt-2">{error}</p>
      )}
    </details>
  );
}
