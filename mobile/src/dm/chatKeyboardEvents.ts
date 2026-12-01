import { useSharedValue } from "react-native-reanimated";
import { KeyboardController, useKeyboardHandler as useLibraryHandler } from "react-native-keyboard-controller";

/**
 * The keyboard events KeyboardChatScrollView (our ChatScroll) listens to on
 * Android, less the ones that are not the keyboard (OSO-1180). A Modal
 * opening on Android 12+ sends a Move at the height the keyboard already has
 * (react-native-keyboard-controller's ModalAttachedWatcher syncs the keyboard
 * position). The list scrolled on that Move to an offset it had saved before
 * (0 = the top): the post page jumped to the top, the chat to the newest
 * message. Up to 1.21.9 that Move came with an End and no Start; since 1.22
 * the sync sends Start, Move and End, so the Start and End now reach the
 * library and only the Move at an unchanged height is dropped. Checked on
 * 1.23.0 (2026-11-12): a keyboard closing after such a Modal may jump by a
 * frame instead of scrolling back evenly, rare since Floating.tsx keeps
 * Modals off an open keyboard.
 *
 * metro.config.js hands this to the library's useChatKeyboard in place of its
 * own hooks import. Not a pnpm patch: a patched package changes the native
 * fingerprint, which would cut every phone off from EAS Updates until new
 * store builds are out. A Move that does change the height still goes
 * through, as upstream; a real one at an unchanged height has nothing new to
 * scroll to.
 */
export function useKeyboardHandler(...[handler, deps]: Parameters<typeof useLibraryHandler>) {
  const started = useSharedValue(false);
  // The keyboard's height as the last event left it — open already, if a page opens with it up.
  const height = useSharedValue(KeyboardController.state().height);
  useLibraryHandler(
    {
      onStart: (e) => {
        "worklet";
        started.value = true;
        handler.onStart?.(e);
      },
      onMove: (e) => {
        "worklet";
        // Even mid-transition: a Start whose End got lost must not let a Modal's through.
        if (e.height === height.value) return;
        height.value = e.height;
        handler.onMove?.(e);
      },
      onInteractive: (e) => {
        "worklet";
        height.value = e.height;
        handler.onInteractive?.(e);
      },
      onEnd: (e) => {
        "worklet";
        const paired = started.value;
        started.value = false;
        if (!paired && e.height === height.value) return;
        height.value = e.height;
        handler.onEnd?.(e);
      },
    },
    deps,
  );
}
