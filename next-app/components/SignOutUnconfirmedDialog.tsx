"use client";

import { useState, useSyncExternalStore } from "react";
import { useLogout, useUnconfirmedSignOut } from "@/lib/hooks/useLogout";
import { useT } from "@/lib/i18n/client";
import common from "@/lib/i18n/messages/common";
import ui from "@/lib/i18n/messages/ui";
import { Dialog, DialogHeader, DialogTitle, DialogDescription, DialogBody, DialogFooter } from "./ui/Dialog";
import { Button } from "./ui/Button";

/**
 * "Vi kunne ikke bekræfte, at du er logget ud" (OSO-1616), for every place
 * that signs out. The drafts and caches are already gone, but the session may
 * be alive, so the page behind is neither signed out nor trustworthy: the way
 * on is to try again, and closing reloads the page, which then shows whoever
 * the server says is signed in.
 *
 * Not `ui/ConfirmDialog`: that one always has a ✕, and offline this must have
 * none. The cached pages went with the drafts, so a reload without a network
 * lands on the service worker's bare "Offline" and takes the warning with it.
 */
export function SignOutUnconfirmedDialog() {
  const unconfirmed = useUnconfirmedSignOut();
  return unconfirmed ? <Unconfirmed {...unconfirmed} /> : null;
}

function subscribeToOnline(l: () => void) {
  window.addEventListener("online", l);
  window.addEventListener("offline", l);
  return () => {
    window.removeEventListener("online", l);
    window.removeEventListener("offline", l);
  };
}

function Unconfirmed({ landOn, failures }: { landOn: string | null; failures: number }) {
  const t = useT(common);
  const tu = useT(ui);
  const logout = useLogout(landOn);
  const [trying, setTrying] = useState(false);
  const online = useSyncExternalStore(subscribeToOnline, () => navigator.onLine, () => true);
  // Held while a retry is on its way: the reload would abort the request that signs out.
  const close = online && !trying ? () => window.location.reload() : undefined;

  return (
    <Dialog open onClose={close}>
      <DialogHeader onClose={online ? () => close?.() : undefined} closeDisabled={trying}>
        <DialogTitle>{t.signOutUnconfirmedTitle}</DialogTitle>
        <DialogDescription>{t.signOutUnconfirmed}</DialogDescription>
      </DialogHeader>
      {/* The description is read once, as the dialog opens. A retry that fails
          changes nothing on screen, so it gets a line of its own, mounted anew
          each time so that it is read each time. */}
      {failures > 1 && !trying && (
        <DialogBody>
          <p key={failures} role="alert" className="text-sm text-foreground">
            {t.signOutStillUnconfirmed}
          </p>
        </DialogBody>
      )}
      <DialogFooter>
        <Button
          disabled={trying}
          onClick={async () => {
            setTrying(true);
            await logout();
            setTrying(false);
          }}
        >
          {trying ? tu.pleaseWait : t.tryAgain}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
