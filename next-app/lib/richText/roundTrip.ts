import { renderTextIntoEditor, serializeEditorToRaw } from "./editorDom";

const NO_EMOJI = new Map();

/**
 * MARKDOWN AS THE EDITOR WRITES IT BACK after drawing it, trimmed: the form a
 * stored text and an edited one are compared in (OSO-1493). The round trip is
 * not byte for byte (`* a` comes back `- a`, a blank line is added after a
 * heading), so a text drawn and left alone must not read as changed, while a
 * change of formatting alone still does. Drawn as `RichTextInput` draws a
 * description, into a detached element; mentions and custom emoji write back
 * the tokens they were drawn from, so neither the labels nor the emoji list
 * changes the answer.
 */
export function editorRoundTrip(markdown: string): string {
  if (!markdown.trim() || typeof document === "undefined") return markdown.trim();
  const el = document.createElement("div");
  renderTextIntoEditor(el, markdown, NO_EMOJI, undefined, true);
  return serializeEditorToRaw(el).trim();
}
