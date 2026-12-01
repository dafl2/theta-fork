import Svg, { Path } from "react-native-svg";

import { EMOJI_CATEGORIES, type EmojiCategory } from "./emoji";

/**
 * THE EMOJI DRAWER'S TABS: solid icons in one colour, as Gboard's, so they
 * read as tabs rather than emoji to send. Material Design Icons' glyphs
 * (@expo/vector-icons' MaterialCommunityIcons.ttf, 24 box), copied as paths:
 * the font is 1.3 MB for eleven icons. The nine categories' are shared with
 * the web's tab strip (next-app/lib/emoji/categories.ts); the two tabs only
 * the app has are here.
 */
export type EmojiTab = EmojiCategory | "frequent" | "custom";

const PATHS: Record<EmojiTab, string> = {
  ...(Object.fromEntries(Object.entries(EMOJI_CATEGORIES).map(([key, c]) => [key, c.icon])) as Record<EmojiCategory, string>),
  frequent: "M12 2.0L12 2.0Q9.3 2.0 7.0 3.4Q4.7 4.7 3.4 7.0Q2.0 9.3 2.0 12Q2.0 14.7 3.4 17.0Q4.7 19.3 7.0 20.6Q9.3 22.0 12 22.0Q14.7 22.0 17.0 20.6Q19.3 19.3 20.6 17.0Q22.0 14.7 22.0 12Q22.0 9.3 20.6 7.0Q19.3 4.7 17.0 3.4Q14.7 2.0 12 2.0ZM17.0 13.9L16.3 15.2L11.0 12.3L11.0 7.0L12.5 7.0L12.5 11.4L17.0 13.9Z",
  custom: "M12 5.5L12 5.5Q13.5 5.5 14.5 6.5Q15.5 7.5 15.5 9Q15.5 10.5 14.5 11.5Q13.5 12.5 12 12.5Q10.5 12.5 9.5 11.5Q8.5 10.5 8.5 9Q8.5 7.5 9.5 6.5Q10.5 5.5 12 5.5ZM5.0 8.0L5.0 8.0Q5.8 8.0 6.5 8.4L6.5 8.4Q6.4 9.5 6.7 10.5Q7.0 11.5 7.6 12.4L7.6 12.4Q7.3 13.1 6.6 13.6Q5.9 14.0 5.0 14.0L5.0 14.0Q3.8 14.0 2.9 13.1Q2.0 12.2 2.0 11.0Q2.0 9.8 2.9 8.9Q3.8 8.0 5.0 8.0ZM19.0 8.0L19.0 8.0Q20.3 8.0 21.1 8.9Q22.0 9.8 22.0 11.0Q22.0 12.2 21.1 13.1Q20.3 14.0 19.0 14.0L19.0 14.0Q18.1 14.0 17.4 13.6Q16.7 13.1 16.4 12.4L16.4 12.4Q17.0 11.5 17.3 10.5Q17.6 9.5 17.5 8.4L17.5 8.4Q18.2 8.0 19.0 8.0ZM5.5 20.0L5.5 18.2Q5.5 17.3 6.4 16.4Q7.3 15.5 8.7 15Q10.2 14.5 12 14.5Q13.8 14.5 15.3 15Q16.7 15.5 17.6 16.4Q18.5 17.3 18.5 18.2L18.5 18.2L18.5 20.0L5.5 20.0ZM3.5 20.0L0 20.0L0 18.5Q0 17.5 1.3 16.7Q2.5 15.8 4.5 15.6L4.5 15.6Q3.5 16.7 3.5 18.2L3.5 18.2L3.5 20.0ZM24 18.5L24 20.0L20.5 20.0L20.5 18.2Q20.5 16.7 19.5 15.6L19.5 15.6Q21.5 15.8 22.7 16.7Q24 17.5 24 18.5L24 18.5Z",
};

export function EmojiTabIcon({ tab, size, color }: { tab: EmojiTab; size: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d={PATHS[tab]} fill={color} />
    </Svg>
  );
}
