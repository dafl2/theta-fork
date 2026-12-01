import { useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import Svg, { Path } from "react-native-svg";

import webVideo from "../../../next-app/lib/i18n/messages/cVideo";
import { useT } from "../i18n";
import { Text } from "../ui/Text";
import { useColourless } from "../ui/useColourless";
import type { Tap } from "./Media";

/**
 * A described video (OSO-1339): the button in its corner, the GIF pause
 * button's look, folds out what the uploader wrote, joined under the video in
 * its dark colour with its own icon and heading, so it reads as the video's
 * and not as the post's text or a comment. The web's VideoPlayer.
 *
 * `playing`: the system's controls are over the video, and its corner is
 * theirs (iOS puts fullscreen there), so the button steps aside; an open
 * description stays. `tap`: the double-tap gate, as the play button's. The
 * panel takes the video's own width (measured), so a narrow video in a
 * message does not stretch, and `radius` rounds its foot as the video's.
 */
export function Described({
  words,
  playing = false,
  always = false,
  tap,
  radius = 0,
  children,
}: {
  words?: string | null;
  playing?: boolean;
  /** No video to watch (still processing, failed): the words are simply shown, as on the web. */
  always?: boolean;
  tap?: Tap;
  radius?: number;
  /** Or a function given `started`, for a player that starts in place and says so. */
  children: ReactNode | ((started: () => void) => ReactNode);
}) {
  const tv = useT(webVideo);
  const edge = useColourless();
  const [open, setOpen] = useState(false);
  const [started, setStarted] = useState(false);
  const [width, setWidth] = useState<number | null>(null);
  const text = words?.trim();
  const child = typeof children === "function" ? children(() => setStarted(true)) : children;
  if (!text) return <>{child}</>;
  const toggle = () => setOpen((v) => !v);
  const shown = always || open;
  return (
    <View>
      <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
        {child}
        {!always && !playing && !started && (
          <Pressable
            onPress={tap ? tap(toggle) : toggle}
            style={styles.describe}
            accessibilityRole="button"
            accessibilityLabel={open ? tv.hideDescription : tv.showDescription}
            accessibilityState={{ expanded: open }}
          >
            <View style={[styles.describeDot, open && styles.describeDotOn, edge && styles.edged]}>
              <DescriptionIcon size={18} color="#fff" />
            </View>
          </Pressable>
        )}
      </View>
      {shown && <DescriptionPanel words={text} style={[width != null && { width }, radius > 0 && { borderBottomLeftRadius: radius, borderBottomRightRadius: radius }]} />}
    </View>
  );
}

/** What the uploader wrote about a video, in the video's dark colour with its own icon and heading (OSO-1339). */
export function DescriptionPanel({ words, style }: { words?: string | null; style?: StyleProp<ViewStyle> }) {
  const tv = useT(webVideo);
  const edge = useColourless();
  const text = words?.trim();
  if (!text) return null;
  return (
    <View style={[styles.description, edge && styles.edged, style]} accessibilityRole="summary">
      <View style={styles.descriptionHead}>
        <DescriptionIcon size={16} color="#d1cffe" />
        <Text style={styles.descriptionHeading}>{tv.descriptionHeading}</Text>
      </View>
      <Text style={styles.descriptionText}>{text}</Text>
    </View>
  );
}

/** A speech bubble with lines: "this tells what is in the video". */
function DescriptionIcon({ size, color }: { size: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M21 15a2 2 0 0 1-2 2H8l-4 4V5a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2z" />
      <Path d="M8 8h9M8 12h6" />
    </Svg>
  );
}

// Media chrome, as the GIF pause button's (ui/Gif): over a video it is always
// dark whatever the theme, so its colours are fixed; Høj kontrast and
// colourless looks add a white edge, as the reaction bar's.
const styles = StyleSheet.create({
  edged: { borderWidth: 1.5, borderColor: "#ffffff" },
  describe: { position: "absolute", left: 6, top: 6, width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  describeDot: { width: 32, height: 32, borderRadius: 16, borderWidth: 1, borderColor: "rgba(255,255,255,0.4)", backgroundColor: "rgba(17,24,39,0.7)", alignItems: "center", justifyContent: "center" },
  describeDotOn: { backgroundColor: "#6e31ff" },
  description: { backgroundColor: "#111827", borderTopWidth: 3, borderTopColor: "#7b59fe", paddingHorizontal: 14, paddingTop: 10, paddingBottom: 12 },
  descriptionHead: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 6 },
  descriptionHeading: { color: "#d1cffe", fontSize: 12, fontWeight: "700" },
  descriptionText: { color: "#f9fafb", fontSize: 15, lineHeight: 21 },
});
