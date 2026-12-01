import { Text as RNText, type TextStyle } from "react-native";

import { mentionRuns, type Mention } from "../comments/mentions";
import type { Theme } from "../ui/theme";
import { interFace } from "../ui/Text";
import { LOOK, lookRuns, markdownLook } from "./markdownTools";

const MENTION = 32;

/**
 * A markdown field's text as it is typed, for a TextInput's children: bold
 * bold, a heading big, a link's text a link, the marks faint, @-mentions in
 * the primary colour (`markdownLook`). The post composer's and the event
 * form's (src/events/MarkdownField.tsx). `size`: the field's font size.
 */
export function markdownSpans(text: string, mentions: Mention[], t: Theme, size: number) {
  const extra: number[] = [];
  for (const r of mentionRuns(text, mentions)) for (let i = 0; i < r.text.length; i++) extra.push(r.mention ? MENTION : 0);
  return lookRuns(text, markdownLook(text), extra).map((r, i) => (
    <RNText key={i} style={spanStyle(r.look, t, size)}>
      {r.text}
    </RNText>
  ));
}

function spanStyle(look: number, t: Theme, size: number): TextStyle | undefined {
  if (!look) return undefined;
  const has = (f: number) => (look & f) !== 0;
  if (has(MENTION)) return { color: t.primary, ...interFace("500") };
  if (has(LOOK.mark)) return { color: t.subtle, ...(has(LOOK.heading) ? { fontSize: Math.round(size * 1.2) } : null) };
  return {
    ...interFace(has(LOOK.bold) || has(LOOK.heading) ? "700" : undefined, has(LOOK.italic)),
    ...(has(LOOK.heading) ? { fontSize: Math.round(size * 1.2) } : null),
    ...(has(LOOK.link) ? { color: t.primary, textDecorationLine: "underline" as const } : null),
  };
}
