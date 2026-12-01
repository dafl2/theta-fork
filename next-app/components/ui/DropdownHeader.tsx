import type { ReactNode } from "react";

/**
 * THE TITLE ROW OF A HEADER DROPDOWN — Beskeder, Notifikationer and the
 * profile menu. One definition, so the three panels that open side by side
 * from the header cannot drift apart again: they did, to 52px, 44px and
 * 44px-plus-4px, because each wrote its own row.
 *
 * The height is FIXED (`h-13`, 52px — Beskeder's, where the 28px "Ny besked"
 * button sets it), not padding around the content, so a row with no button
 * is exactly as tall as one with.
 *
 * `title` is a node rather than a string so Notifikationer can carry its
 * "(3 ulæste)" beside the name; `children` go on the right.
 */
export function DropdownHeader({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <div className="h-13 px-4 shrink-0 flex items-center justify-between gap-3 border-b border-border">
      <h3 className="min-w-0 truncate text-sm font-semibold text-foreground">{title}</h3>
      {children}
    </div>
  );
}
