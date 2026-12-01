"use client";

import { Loader } from "@/components/ui/Loading";

/**
 * The channel's frame before its group is known (2026-10-23): the header's
 * bar, its name's room empty, and the loader at the bottom of the column,
 * where the newest posts will be.
 */
export function ChannelFrameLoading() {
  return (
    <div className="flex h-[calc(100dvh-3.5rem-1px)] flex-col bg-surface">
      <div aria-hidden="true" className="shrink-0 h-12 border-b border-border" />
      <div className="flex-1 min-h-0 flex flex-col justify-end">
        <Loader />
      </div>
    </div>
  );
}
