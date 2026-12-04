/**
 * WINDOWS HIGH CONTRAST (forced colors) — the looks several elements share.
 * The mode throws every ground and shadow away and repaints text and borders
 * in a few system colours, so whatever was told apart by a fill alone (a
 * field, a filled button, the chosen option) needs a border or a system
 * colour of its own there. `forced-colors:` only: the normal Lys and Mørk
 * looks are untouched.
 *
 * Colours are written `[color:…]`, so Tailwind cannot read a bare system
 * colour name as some other kind of value and drop the class.
 */

/** A field drawn as a grey pill with no edge (comment, post, message): a 1px edge. */
export const FIELD_EDGE = "forced-colors:border forced-colors:border-[color:CanvasText]";

/** A filled button, whose fill is all that made it a button: a 1px edge. */
export const BUTTON_EDGE = "forced-colors:border forced-colors:border-[color:ButtonText]";

/**
 * The CHOSEN option of a choice drawn as buttons: the system's selection
 * colours, filled, so the choice survives the mode (its normal fill does not).
 * The fill is kept by `forced-color-adjust-none`, which also stops the mode
 * repainting what is inside — so every text and icon inside is told
 * HighlightText too (`**:`), or a grey line would keep its normal grey.
 */
export const CHOSEN_FILL =
  "forced-colors:forced-color-adjust-none forced-colors:bg-[color:Highlight] forced-colors:text-[color:HighlightText] forced-colors:**:text-[color:HighlightText]";

/**
 * A tab that is NOT chosen. Its bar is see-through, which the mode paints in
 * the text colour — a bar under every tab, so none looks chosen. The page's
 * own Canvas instead, so only the chosen tab keeps a bar.
 */
export const UNCHOSEN_TAB = "forced-colors:border-b-[color:Canvas]";

/**
 * A dot drawn by its fill alone (an event on a day, a filter that is on, a
 * status): the mode drops the fill and the dot is gone. Kept, in the text
 * colour, by `forced-color-adjust-none`.
 */
export const DOT_FILL = "forced-colors:forced-color-adjust-none forced-colors:bg-[color:CanvasText]";
