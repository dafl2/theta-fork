// Relative imports: the native app imports this file, and it has no `@/` alias.

/**
 * DOUBLE TAP (OSO-928, Thea 2026-11-22/24). On a reaction pill it adds or
 * takes back yours; on a message it opens the reaction bar; on a post or a
 * comment it does nothing (a single tap opens it). A reader who may not react
 * gets nothing from it: a double tap is too easy to do by accident to be
 * answered with a dialog.
 *
 * Shared by the web and the app: how long a first tap waits for a second,
 * and the splitter that tells the two apart.
 */
/** How long a first tap waits for a second; the web's and the app's single taps on a picture wait this long. */
export const DOUBLE_TAP_MS = 250;

/**
 * Tells a double tap from a single one. `tap` answers true for the second tap
 * of a pair; a lone tap's `single` runs once the window has passed with no
 * second one. The caller decides what a tap may be: a link or a button is
 * never fed to this, so it stays instant.
 */
export function tapSplitter(ms = DOUBLE_TAP_MS) {
  let last = -Infinity;
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    tap(single?: () => void, now = Date.now()): boolean {
      clearTimeout(timer);
      timer = undefined;
      if (now - last <= ms) {
        last = -Infinity;
        return true;
      }
      last = now;
      if (single) timer = setTimeout(single, ms);
      return false;
    },
    /** Unmount: a waiting single tap must not open a lightbox on a card that is gone. */
    cancel() {
      clearTimeout(timer);
    },
  };
}
