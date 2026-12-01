"use client";

import { useT } from "@/lib/i18n/client";
import m from "./messages";

/**
 * An unclaimed imported message's name over its bubble (OSO-1016): the
 * Messenger name as it was, and "· importeret" quieter after it — what the
 * message is, not part of who wrote it. The plain-text form (`useAuthorName`)
 * is what the lightbox, quotes and labels use.
 */
export function ImportedName({ name }: { name: string }) {
  const t = useT(m);
  return (
    <>
      {name}
      <span className="font-normal text-subtle-foreground">{` · ${t.imported}`}</span>
    </>
  );
}
