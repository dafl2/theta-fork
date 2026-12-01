/**
 * Hand the browser a file to save: a blob as a download named `name`. The one
 * way the web does it (the event's .ics, an invite link's QR code).
 *
 * The link is in the document while it is clicked, because not every browser
 * follows a detached one, and the object URL is let go a second later: the
 * download must have started before it stops resolving.
 */
export function saveBlob(blob: Blob, name: string): void {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
