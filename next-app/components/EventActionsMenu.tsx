"use client";

import type { ThetaEvent } from "@/lib/hooks/useEvents";
import { useSetEventMuted } from "@/lib/hooks/useEventOrganizers";
import { useSignedIn } from "@/lib/hooks/useSignedIn";
import { errorText } from "@/lib/errors";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/eventOrganizers";
import { ActionMenu, ActionMenuItem } from "./ui/ActionMenu";

/**
 * THE EVENT'S "…" MENU (OSO-1228): "Slå notifikationer fra / til", for any
 * signed-in reader. What it silences is the server's rule — every
 * notification about the event except its cancellation — and `event.muted`
 * is the server's answer, re-read after the switch.
 */
export function EventActionsMenu({ event }: { event: ThetaEvent }) {
  const t = useT(m);
  const signedIn = useSignedIn();
  const mute = useSetEventMuted(event.id);
  if (signedIn !== true) return null;
  return (
    <div className="relative">
      <ActionMenu label={t.eventActions} triggerTitle={t.eventActions} panelClassName="top-full mt-1 w-60">
        <ActionMenuItem onSelect={() => mute.mutate(!event.muted)}>
          {event.muted ? t.unmute : t.mute}
        </ActionMenuItem>
      </ActionMenu>
      {/* Said once it has happened: the menu is closed by then. */}
      <p role="status" className="sr-only">
        {mute.isSuccess ? (mute.variables ? t.muted : t.unmuted) : ""}
      </p>
      {/* A failure is said where the menu was, as the app's sheet says it
          and the conversation menu does; the next switch clears it. */}
      {mute.isError && (
        <p
          role="alert"
          className="absolute right-0 top-full mt-1 w-56 text-xs text-destructive bg-surface rounded-lg border border-border px-3 py-2 shadow-lg z-50"
        >
          {errorText(mute.error, t.muteFailed)}
        </p>
      )}
    </div>
  );
}
