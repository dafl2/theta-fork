"use client";

import { useEffect } from "react";
import { useMe } from "@/lib/hooks/useCurrentUser";
import { nativeBridge } from "@/lib/nativeBridge";
import {
  applyLook,
  applyTheme,
  isTextSize,
  isTheme,
  onSystemContrastChange,
  readLook,
  readTheme,
  rememberLook,
  rememberTheme,
  type Look,
} from "@/lib/appearance";

/**
 * A THEME CHOSEN ON ANOTHER DEVICE FOLLOWS THE PERSON HERE — `LocaleSync`'s
 * twin. Renders nothing. When the account's `theme` differs from this
 * device's, adopt the account's. No reload: the theme is a class on the root
 * element, so it is simply put there. The rest of Udseende (text size, bold
 * text, high contrast) the same way; a field the account has never set
 * (`null`) leaves this device's choice alone. Not inside the app: it writes
 * what is in effect on the phone (mobile/src/bridge.ts), its Fed tekst and
 * contrast settings included, which the account does not hold.
 */
export function ThemeSync() {
  const { data: me } = useMe();
  const wanted = me?.theme;
  const textSize = me?.textSize;
  const boldText = me?.boldText;
  const highContrast = me?.highContrast;

  useEffect(() => {
    if (!isTheme(wanted) || wanted === readTheme()) return;
    rememberTheme(wanted);
    applyTheme(wanted);
  }, [wanted]);

  useEffect(() => {
    if (nativeBridge()) return;
    const here = readLook();
    const change: Partial<Look> = {};
    if (isTextSize(textSize) && textSize !== here.textSize) change.textSize = textSize;
    if (typeof boldText === "boolean" && boldText !== here.boldText) change.boldText = boldText;
    if (typeof highContrast === "boolean" && highContrast !== here.highContrast) change.highContrast = highContrast;
    if (Object.keys(change).length > 0) rememberLook(change);
  }, [textSize, boldText, highContrast]);

  // The browser's own ask for more contrast, turned on or off while a page is open.
  useEffect(() => onSystemContrastChange(() => applyLook(readLook())), []);

  return null;
}
