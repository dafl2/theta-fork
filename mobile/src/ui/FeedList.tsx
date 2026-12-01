import { FlashList, type FlashListProps, type FlashListRef } from "@shopify/flash-list";
import { useEffect, useImperativeHandle, useRef, type Ref } from "react";
import { FlatList, type FlatListProps } from "react-native";

import { useHidingScroll } from "./HidingHeader";
import { useScreenReader } from "./useScreenReader";

/** What a feed's owner can do with its list, whichever list draws it. */
export type FeedListRef = {
  scrollToTop: (o?: { animated?: boolean }) => void;
  scrollToOffset: (o: { offset: number; animated?: boolean }) => void;
};

/**
 * A FEED OF CARDS (the feed, Nyheder): FlashList, which recycles its cells,
 * and react-native's FlatList while a screen reader is on (OSO-1339).
 * FlashList lays its cells out absolutely and keeps only a draw distance
 * mounted, so VoiceOver's swipe from the first post found no next one and
 * left for the dock. FlatList's cells stand in order, and VoiceOver steps
 * through them and scrolls the list as it goes. Same props either way:
 * those FlashList takes that FlatList takes too.
 *
 * The swap, when a screen reader is turned on or off, starts the list again
 * at its top without a scroll event: a HidingHeader above it comes back as it
 * does there, and `onReset` tells an owner that keeps the offset itself.
 */
export function FeedList<T>({ ref, onReset, ...props }: FlashListProps<T> & { ref?: Ref<FeedListRef>; onReset?: () => void }) {
  const reader = useScreenReader();
  const flash = useRef<FlashListRef<T>>(null);
  const flat = useRef<FlatList<T>>(null);
  const { atTop } = useHidingScroll();
  const was = useRef(reader);
  const reset = useRef(onReset);
  reset.current = onReset;
  useEffect(() => {
    if (was.current === reader) return;
    was.current = reader;
    atTop?.();
    reset.current?.();
  }, [reader, atTop]);
  useImperativeHandle(
    ref,
    () => ({
      scrollToTop: (o) => (reader ? flat.current?.scrollToOffset({ offset: 0, animated: o?.animated }) : flash.current?.scrollToTop(o)),
      scrollToOffset: (o) => (reader ? flat.current : flash.current)?.scrollToOffset(o),
    }),
    [reader],
  );
  // The renderItem/viewability types differ only in fields neither feed reads (FlashList's `target`, FlatList's `separators`).
  // Every cell kept attached and a wide window mounted: Android detaches clipped
  // cells, and TalkBack cannot step to a cell that is not there.
  if (reader) return <FlatList ref={flat} {...(props as unknown as FlatListProps<T>)} removeClippedSubviews={false} windowSize={21} />;
  return <FlashList ref={flash} {...props} />;
}
