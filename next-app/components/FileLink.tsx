"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { downloadUrl, fetchFile } from "@/lib/api/uploads";
import { deviceKind } from "@/lib/device";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/cFiles";
import { Button } from "./ui/Button";
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from "./ui/Dialog";
import { Loader } from "./ui/Loading";

/**
 * Whether a tap on this file link opens the dialog: an iPhone or iPad (an
 * iPad's Safari says "Macintosh", so `deviceKind` asks for touch too), and
 * only for a file this origin serves. A CDN or Bunny link stays a link.
 *
 * Not in the app's WebView (it says iPhone too): the app opens the link
 * itself, and its bridge does not take a `download` link, so "Hent" would do
 * nothing there. The server marks `<html>` (app/layout.tsx).
 *
 * Not `display-mode: standalone` as `InstallPrompt` asks it: that would also
 * catch an installed web app on Android or a computer, whose new-tab file
 * already has a close button and a download.
 */
function opensInDialog(href: string): boolean {
  return (
    deviceKind() === "ios" &&
    document.documentElement.dataset.nativeShell !== "1" &&
    new URL(href, window.location.href).origin === window.location.origin
  );
}

/** In a Safari tab, "Hent" saves to Downloads; in a home-screen web app it is the dead end itself. */
const inWebApp = () => (navigator as Navigator & { standalone?: boolean }).standalone === true;

const isPdf = (name: string) => /\.pdf$/i.test(name);

function share(file: File) {
  // Dismissing the sheet rejects; that is not an error.
  navigator.share({ files: [file] }).catch(() => {});
}

/**
 * A link to an uploaded file: a new tab, where the browser's own viewer
 * offers saving and closing.
 *
 * EXCEPT ON AN IPHONE OR IPAD (OSO-1628). In a home-screen web app (every
 * home-screen site, since iPadOS 26) a file opened from the page fills the
 * app's one window with no browser bar: no way to close it and nothing to
 * save it with, so the app has to be force-quit (WebKit bug 290847; a
 * download ends the same way). In a Safari tab the reader asked for a way to
 * save it to Downloads. So there a tap opens a dialog: a PDF is shown in it,
 * the ✕ closes it, "Del eller gem" hands the file to the share sheet (Gem i
 * Filer), and in a tab "Hent" saves it.
 */
export function FileLink({
  href,
  name,
  className,
  "aria-label": ariaLabel,
  children,
}: {
  href: string;
  /** The filename: the dialog's title, and the name the file is shared under. */
  name: string;
  className?: string;
  "aria-label"?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className={className}
        aria-label={ariaLabel}
        onClick={(e) => {
          if (!opensInDialog(href)) return;
          e.preventDefault();
          setOpen(true);
        }}
      >
        {children}
      </a>
      {open && <FileDialog href={href} name={name} onClose={() => setOpen(false)} />}
    </>
  );
}

function FileDialog({ href, name, onClose }: { href: string; name: string; onClose: () => void }) {
  const t = useT(m);
  const pdf = isPdf(name);
  // Fetched up front only to show a PDF; anything else (a video, a 100 MB
  // archive) only when it is to be shared.
  const [wanted, setWanted] = useState(pdf);
  const shareOnArrival = useRef(false);
  const file = useQuery({
    // Not under "v1": this is bytes, not a resource, and several hooks walk
    // every `["v1"]` entry with `setQueriesData`.
    queryKey: ["file", href],
    // The signal: closing the dialog stops the download.
    queryFn: ({ signal }) => fetchFile(href, name, signal),
    enabled: wanted,
    gcTime: 0,
    staleTime: Infinity,
    // A failure is a file this page cannot read; asking again cannot change
    // that, and the dialog then offers the plain link.
    retry: false,
  });
  // A share asked for before the file was here: offered as it arrives. If the
  // browser no longer counts that as the tap, the button is there to tap again.
  useEffect(() => {
    if (!file.data || !shareOnArrival.current) return;
    shareOnArrival.current = false;
    share(file.data);
  }, [file.data]);

  // The PDF's object URL lives exactly as long as the blob it was made from.
  const frame = useRef<HTMLIFrameElement>(null);
  const shown = file.data && (pdf || file.data.type === "application/pdf") ? file.data : null;
  useEffect(() => {
    if (!shown || !frame.current) return;
    const url = URL.createObjectURL(shown);
    frame.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [shown]);

  const canShare = typeof navigator.canShare === "function";
  // The plain link, last resort: in a home-screen web app it is the dead end
  // this dialog avoids, but better than no way to the file at all.
  const openLink = (
    <a href={href} target="_blank" rel="noopener noreferrer" className="text-primary underline">
      {t.openFile}
    </a>
  );

  return (
    <Dialog open onClose={onClose} className="max-w-3xl">
      <DialogHeader onClose={onClose}>
        <DialogTitle className="truncate">{name}</DialogTitle>
      </DialogHeader>
      {(pdf || shown || file.isError || !canShare) && (
        <DialogBody scroll={false} className={shown ? "p-0" : undefined}>
          {file.isError ? (
            <p className="text-sm text-muted-foreground">
              {t.fileFailed} {openLink}
            </p>
          ) : shown ? (
            <iframe ref={frame} title={name} className="block h-[70dvh] w-full" />
          ) : pdf ? (
            <Loader fill={false} label={t.loadingFile} className="py-8" />
          ) : (
            <p className="text-sm">{openLink}</p>
          )}
        </DialogBody>
      )}
      {((canShare && !file.isError) || !inWebApp()) && (
        <DialogFooter>
          {!inWebApp() && (
            <Button asChild variant="secondary">
              <a href={downloadUrl(href)} download={name}>
                {t.download}
              </a>
            </Button>
          )}
          {/* After a failed fetch it could do nothing; the plain link is above. */}
          {canShare && !file.isError && (
            <Button
              disabled={file.isFetching}
              onClick={() => {
                if (file.data) return share(file.data);
                shareOnArrival.current = true;
                setWanted(true);
              }}
            >
              {file.isFetching && !pdf ? t.loadingFile : t.shareOrSave}
            </Button>
          )}
        </DialogFooter>
      )}
    </Dialog>
  );
}
