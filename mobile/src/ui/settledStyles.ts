/**
 * Reanimated 4.5 hands an animated style to React once it has stood still for
 * a second (every 500 ms it asks for the settled ones, keeps them in React
 * state and draws them last), and in that same call its native side first
 * erases every copy that is two seconds old. An app that is paused in between
 * never gets the hand-over: a value that changed in the last second before a system
 * picker, the camera or another app took the screen is dropped, and React
 * draws the one it was handed before. The composer stood where the open attach
 * panel or the keyboard had put it (OSO-1518), an inbox row stayed blank
 * (OSO-1519).
 *
 * So the app never asks. The native side then keeps every animated style for
 * as long as its view lives and lays it over what React draws, which is how
 * Reanimated worked before this hand-over (the static flag
 * FORCE_REACT_RENDER_FOR_SETTLED_ANIMATIONS off; setting the flag itself needs
 * a new build). Imported first in app/_layout.tsx, before any view mounts.
 * The web has no hand-over: settledStyles.web.ts is empty.
 */
// `require`, typed here: an import would make tsc check Reanimated's own sources. The
// path is the one Metro resolves the package's files to ("react-native": "src/index"),
// so this is the object its animated components use.
const { PropsRegistryGarbageCollector } = require("react-native-reanimated/src/PropsRegistryGarbageCollector") as {
  PropsRegistryGarbageCollector: { registerInterval: () => void };
};

// Loud, not silent, when an upgrade renames it: the composer bugs would come back unnoticed.
if (typeof PropsRegistryGarbageCollector?.registerInterval !== "function")
  throw new Error("settledStyles.ts: react-native-reanimated's PropsRegistryGarbageCollector changed; check the settled-style hand-over is still off (OSO-1518)");
PropsRegistryGarbageCollector.registerInterval = () => {};
