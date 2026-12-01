import { requireOptionalNativeModule } from "expo";
import type { ReactNode } from "react";

/**
 * GIFs and stickers from the keyboard, and a picture pasted into the field
 * (OSO-1421): expo-paste-input's native wrapper finds the TextInput inside it
 * and hands over what the field cannot hold as local files. On Android that is
 * Gboard's GIF and sticker panels (the rich content API, Android 12 and up in
 * the library) and a pasted picture; on iOS a pasted picture or GIF, a sticker
 * and a Genmoji. A GIF arrives as its own bytes, so it stays animated.
 *
 * Builds from before 1.0.8, which an EAS Update can still reach, have no such
 * view: there, and on the web preview, the field is left as it was. Required,
 * not imported, so an old binary never loads it (RichField's reason).
 */
const Wrapper = requireOptionalNativeModule("ExpoPasteInput") ? (require("expo-paste-input") as typeof import("expo-paste-input")).TextInputWrapper : null;

export function KeyboardMedia({ onMedia, children }: { onMedia?: (uris: string[]) => void; children: ReactNode }) {
  if (!Wrapper || !onMedia) return children;
  return <Wrapper onPaste={(p) => p.type === "images" && onMedia(p.uris)}>{children}</Wrapper>;
}
