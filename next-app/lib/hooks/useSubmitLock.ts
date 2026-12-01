import { useCallback, useRef } from "react";

/**
 * ONE SUBMIT AT A TIME, FROM THE FIRST CLICK.
 *
 * `disabled={mutation.isPending}` only lands after React has re-rendered, and
 * a double click delivers its second click before that: QA saw two
 * `POST /groups` and two identical sub-groups from one double click on Opret.
 * The lock is a ref, so it holds from the first click on.
 *
 *   const lock = useSubmitLock();
 *   lock(() => mutation.mutateAsync(body, { onSuccess }));
 *
 * Released when the promise settles, so a failed submit can be tried again.
 * The rejection is swallowed here: the mutation's own `isError`/`error` is
 * what the form shows.
 */
export function useSubmitLock(): (run: () => Promise<unknown>) => void {
  const held = useRef(false);
  return useCallback((run: () => Promise<unknown>) => {
    if (held.current) return;
    held.current = true;
    run()
      .catch(() => {})
      .finally(() => {
        held.current = false;
      });
  }, []);
}
