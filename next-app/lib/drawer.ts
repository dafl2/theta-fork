/**
 * THE ONE DRAWER — which surface holds it, and which one is waiting.
 *
 * On a phone a short list of choices opens in a drawer from the bottom (Apple's
 * "Sheets", NN/g's "Bottom sheets"), and there is ONE of it for the whole site:
 * never two on screen, never one sliding up over another. A row that leads to
 * another drawer (Del → Del i en gruppe) closes the first, and the next one
 * comes up when the first is down — when its slide has ENDED, not after a
 * timer that guesses how long the slide takes.
 *
 * So this is a queue of one. `components/ui/Drawer.tsx` is both halves: each
 * `Drawer` asks for the panel while it is open, and the `DrawerHost` at the
 * root draws it and says when a leaving drawer is down (`settled`).
 *
 * THE OWNER'S `open` IS THE TRUTH. The host never closes a drawer itself: a
 * tap on the scrim, Escape or a swipe calls the owner's `close`, the owner
 * sets its own state, and its `Drawer` releases the panel. Nothing here can
 * disagree with the component that opened it.
 */
export interface DrawerEntry {
  id: string;
  /** Asks the owner to close: its `onClose`. */
  close: () => void;
  /** The page it was asked for on: another page closes it (`DrawerHost`). */
  path: string;
}

export interface DrawerState {
  /** The drawer on screen, coming up or going down. */
  shown: DrawerEntry | null;
  /** `shown` is on its way down. */
  leaving: boolean;
  /** Asked for while another was on screen: comes up once that one is down. */
  next: DrawerEntry | null;
  /** The panel's body, which the shown drawer's content is drawn into. */
  slot: HTMLElement | null;
}

let state: DrawerState = { shown: null, leaving: false, next: null, slot: null };
const listeners = new Set<() => void>();

function set(next: DrawerState) {
  state = next;
  for (const listener of listeners) listener();
}

export function subscribeToDrawer(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function drawerState(): DrawerState {
  return state;
}

/** Whether a drawer is up now, and not on its way down. */
export function drawerIsUp(): boolean {
  return state.shown != null && !state.leaving;
}

/**
 * A drawer opens: at once when nothing is on screen, else after what is.
 *
 * The one on screen is told to close as well, so an owner that did not close
 * its own drawer on the way to the next is not left believing it is open.
 * The same for a drawer that was waiting and is passed over: the latest ask
 * wins, and every owner whose ask is dropped hears `close`, so no button is
 * left saying "open" with no drawer. Asked again by the drawer that is on its
 * way down (Strict Mode's second effect, or a quick reopen), it stays up.
 */
export function requestDrawer(entry: DrawerEntry) {
  const { shown, next } = state;
  const passedOver = next != null && next.id !== entry.id ? next : null;
  if (shown == null) {
    set({ ...state, shown: entry, leaving: false, next: null });
  } else if (shown.id === entry.id) {
    if (!state.leaving) return;
    set({ ...state, shown: entry, leaving: false, next: null });
  } else {
    const wasUp = !state.leaving;
    set({ ...state, leaving: true, next: entry });
    if (wasUp) shown.close();
  }
  passedOver?.close();
}

/** A drawer closes: down if it is on screen, out of the queue if it waits. */
export function releaseDrawer(id: string) {
  if (state.next?.id === id) set({ ...state, next: null });
  else if (state.shown?.id === id && !state.leaving) set({ ...state, leaving: true });
}

/** The host: the leaving drawer is down. The waiting one, if any, comes up. */
export function drawerSettled() {
  if (!state.leaving) return;
  set({ ...state, shown: state.next, leaving: false, next: null });
}

/** The host: where the shown drawer's content goes. */
export function setDrawerSlot(slot: HTMLElement | null) {
  if (slot !== state.slot) set({ ...state, slot });
}

/** Tests only: back to nothing open. */
export function resetDrawer() {
  set({ shown: null, leaving: false, next: null, slot: state.slot });
}
