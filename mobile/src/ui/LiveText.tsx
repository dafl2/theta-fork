import { Children, forwardRef, isValidElement, useEffect, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, Platform, type Text as RNText, type TextProps } from "react-native";

import { liveThrottle } from "../../../next-app/lib/liveThrottle";
import { arrivalCounter } from "../../../next-app/lib/newArrivals";
import { Text } from "./Text";

/**
 * SAY IT ON iOS TOO. `accessibilityLiveRegion` makes TalkBack read a text as
 * it appears or changes, but it is Android's alone: VoiceOver has no live
 * regions, so on an iPhone the same error or "Sender…" said nothing (WCAG
 * 4.1.3). There, the text is announced instead, each time it changes.
 * `changesOnly`: not the text it starts with — a heading or counter that is
 * there as a sheet opens, which VoiceOver reads with the sheet anyway.
 */
export function useAnnounce(text: string | null | false | undefined, changesOnly = false) {
  const first = useRef(changesOnly);
  useEffect(() => {
    if (first.current) first.current = false;
    else if (text) sayOnIos(text);
  }, [text]);
}

/**
 * What a live region says on Android, said on iOS: for a text that is said
 * at a press (Opret pressed again with the same field still missing), which
 * `useAnnounce` would not repeat as the text has not changed.
 */
export function sayOnIos(text: string) {
  if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(text);
}

/**
 * "1 ny besked", "2 nye kommentarer" (OSO-1339, the web's
 * `NewArrivalsAnnouncer`): what somebody else adds to a list that polls,
 * said on both platforms — a list has no one text for a live region to read.
 * `takeArrivals` decides what counts; what lands within `gapMs` of the last
 * announcement is added up and said once the gap is over (`liveThrottle`).
 */
export function useAnnounceArrivals<T extends { id: number | string }>(
  items: readonly T[] | undefined,
  counts: (item: T) => boolean,
  say: (n: number) => string,
  /** When an item was written, for a list that fills in older stretches later (`takeArrivals`). */
  at?: (item: T) => string,
  gapMs = 5000,
) {
  const latest = useRef({ counts, say, at });
  useEffect(() => {
    latest.current = { counts, say, at };
  });
  const [throttle] = useState(() => liveThrottle((text) => AccessibilityInfo.announceForAccessibility(text), gapMs));
  const [take] = useState(() => arrivalCounter<T>(throttle.say));
  useEffect(() => () => throttle.stop(), [throttle]);
  useEffect(() => {
    if (items) take(items, latest.current.counts, latest.current.say, latest.current.at);
  }, [items, take]);
}

/** The words in a Text's children ("2 / 5" from `{current + 1} / {images.length}`). */
export function spokenText(children: ReactNode): string {
  let out = "";
  Children.forEach(children, (child) => {
    if (typeof child === "string" || typeof child === "number") out += child;
    else if (isValidElement<{ children?: ReactNode }>(child)) out += spokenText(child.props.children);
  });
  return out.trim();
}

/**
 * A TEXT THAT IS READ OUT when it appears or changes — an error under a field,
 * "Sender…", the image counter — on Android by its live region and on iOS by
 * an announcement. `quietOnIos`: only the live region is kept, for a text
 * the screen already says at a press (`sayOnIos`; VoiceOver would say it
 * twice), or one that comes and goes as you type (VoiceOver would cut into
 * the letters typed). `changesOnly`: see `useAnnounce`.
 */
export const LiveText = forwardRef<RNText, TextProps & { quietOnIos?: boolean; changesOnly?: boolean }>(function LiveText(
  { children, quietOnIos, changesOnly, ...props },
  ref,
) {
  useAnnounce(!quietOnIos && spokenText(children), changesOnly);
  return (
    <Text ref={ref} accessibilityLiveRegion="polite" {...props}>
      {children}
    </Text>
  );
});
