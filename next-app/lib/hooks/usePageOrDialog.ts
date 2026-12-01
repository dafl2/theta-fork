import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";
import { isPhone } from "./useIsDesktop";

/**
 * A TASK THAT IS A PAGE ON A PHONE AND A DIALOG FROM `sm` UP (OSO-1532) — the
 * one place that decides which. `start(value)` goes to `href(value)` on a
 * phone, where typing gets the screen; anywhere wider it opens the dialog:
 * `open` holds the value it was started with until `close`, and the caller
 * draws its dialog while it is set.
 *
 * Asked at the moment of the click (`isPhone`), as every phone/computer
 * switch here is.
 */
export function usePageOrDialog<T = void>(href: (value: T) => string) {
  const router = useRouter();
  const [open, setOpen] = useState<{ value: T } | null>(null);
  // Stable, so an effect may close it.
  const close = useCallback(() => setOpen(null), []);
  return {
    open,
    start: (value: T) => {
      if (isPhone()) router.push(href(value));
      else setOpen({ value });
    },
    close,
  };
}
