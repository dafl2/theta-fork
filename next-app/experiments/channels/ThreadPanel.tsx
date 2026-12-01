"use client";

import { useRef } from "react";
import { CloseIcon } from "@/experiments/channels/GroupAboutDialog";
import { CODE_BLOCKS } from "@/experiments/channels/codeBlocks";
import { RESIZE_HANDLE, useResizableWidth } from "@/experiments/channels/useResizableWidth";
import { useFocusReplyBox } from "@/experiments/channels/useFocusReplyBox";
import { useT } from "@/lib/i18n/client";
import m from "@/experiments/channels/messages";

/**
 * The right-hand thread column, widened by dragging its left edge (full
 * screen on a phone). Headed "Tråd" with the channel's `# name`, as in
 * Slack: on a phone the panel covers the channel, and the name is what is
 * left of where you are.
 */
export function ThreadPanel({
  threadId,
  channelName,
  onClose,
  children,
}: {
  threadId: number;
  channelName: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const t = useT(m);
  const ref = useRef<HTMLElement>(null);
  useFocusReplyBox(ref, threadId);
  const { width, handleProps } = useResizableWidth("theta-channel-thread-width", {
    initial: 448,
    min: 320,
    max: 800,
    edge: "left",
  });
  return (
    <aside
      ref={ref}
      aria-label={t.thread}
      data-channel-thread=""
      style={{ "--thread-w": `${width}px` } as React.CSSProperties}
      // `max-w`: whatever width was dragged, the stream keeps 20rem beside it.
      className="relative w-full lg:w-(--thread-w) lg:max-w-[calc(100%-20rem)] shrink-0 flex flex-col border-l border-border bg-muted"
    >
      <div {...handleProps} aria-label={t.resizeThread} className={`${RESIZE_HANDLE} -left-0.5`} />
      <div className="shrink-0 flex items-center gap-2 px-4 h-12 border-b border-border bg-surface">
        {/* Under the title on a phone, beside it on a desktop (Slack's two). */}
        <div className="min-w-0 flex flex-col lg:flex-row lg:items-baseline lg:gap-2">
          <h2 className="font-semibold text-foreground leading-tight">{t.thread}</h2>
          <p className="truncate text-xs lg:text-sm text-muted-foreground">
            <span aria-hidden="true" className="mr-0.5">{"#"}</span>
            {channelName}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={t.closeThread}
          className="ml-auto shrink-0 p-1 rounded text-muted-foreground hover:bg-surface-2"
        >
          <CloseIcon />
        </button>
      </div>
      {/* No bottom padding: the reply box docks flush to the panel's edge. */}
      <div className={`flex-1 min-h-0 overflow-y-auto pt-2 ${CODE_BLOCKS}`}>{children}</div>
    </aside>
  );
}
