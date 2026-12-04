import { useColorScheme } from "react-native";

import { useLook } from "../settings/appearance";

/**
 * Theta's tokens (next-app/app/globals.css) as the DM screens use them. Own
 * bubbles are the brand violet; theirs a neutral that holds contrast in both
 * schemes.
 */
const light = {
  bg: "#ffffff",
  surface: "#f3f4f6",
  surface2: "#e5e7eb",
  // The segmented control (the web's Segmented): gray-200 track, white chip.
  segTrack: "#e5e7eb",
  segChip: "#ffffff",
  // Unread rows (the web's UNREAD_ROW_BG): violet-100 — notifications and messages alike.
  unreadRow: "#e6e5ff",
  // A comment or reply new to the reader — the web's (globals.css
  // --highlight-muted): sky in both schemes, the tint alone.
  highlight: "#e0f2fe",
  // A searched word in a message (OSO-815): one marker on every bubble, own or not, with its own dark ink.
  searchMark: "#bae6fd",
  searchMarkText: "#030712",
  // A switch that is off (the web's Switch): gray-300, so it reads as a control, not as disabled.
  // 3:1 or more on white and the grey fill: a switch you can see is off (gray-300 was 1.5:1).
  switchOff: "#858d9a",
  // A switch that is on: the web's violet-600, in both schemes.
  switchOn: "#6e31ff",
  // A search field (SearchField): one look everywhere — a filled bar with an
  // edge, so it stands off the page in both schemes (Thea, 2026-10-07: "more
  // contrast vs background in dark mode").
  field: "#ffffff",
  fieldBorder: "#e5e7eb",
  // A form's text box (the web's FIELD_CLASS, border-border-strong): gray-300 / gray-600.
  inputBorder: "#d1d5db",
  // The page and its boxes, as on the web (Thea, 2026-10-07: "background
  // everywhere gray again like in web … the boxes white"): white cards on the
  // gray-100 page; dark: gray-900 cards on the gray-950 page.
  ground: "#f3f4f6",
  card: "#ffffff",
  cardBorder: "rgba(0,0,0,0.08)",
  // A borderless filled shape inside a post (comment bubble, code, an image's
  // placeholder): one step off both the card and the post screen.
  fill: "#f3f4f6",
  // A feed card with a group bar across its top: a darker edge than `cardBorder`, so the
  // card stands off the page (Thea, 2026-11-05, option J).
  feedEdge: "#c0c4cc",
  text: "#111827",
  // The two greys reach WCAG 1.4.3's 4.5:1 on every ground they are drawn on,
  // the grey bubble (#f3f4f6) included (OSO-1339): muted 6.9:1, subtle 5.5:1
  // there. The smallest step that passes; they were #6b7280 (4.4:1 on the
  // bubble) and #9ca3af (2.3:1).
  muted: "#4b5563",
  subtle: "#5b6370",
  // A text field's placeholder, readable on the grey fields too (5.5:1 on
  // #f3f4f6), and still apart from what was typed (Thea, 2026-10-07).
  placeholder: "#5b6370",
  border: "rgba(0,0,0,0.08)",
  // A link in a form ("Jeg har glemt min adgangskode") and a password
  // field's eye: the primary, as on the web. Violet-500 was 4.5:1 on white
  // and 4:1 on the dark card.
  link: "#6e31ff",
  primary: "#6e31ff",
  primaryText: "#ffffff",
  primaryMuted: "#f1f1fe",
  // A solid violet fill under white words (GradientButton), the web's
  // --primary-solid: Deep Violet, 5.9:1; Høj kontrast's violet-800 10.3:1.
  primarySolid: "#6e31ff",
  /** An edge round a solid fill that alone does not stand off the page
   *  (primarySolid, mineBubble, dangerSolid): only dark Høj kontrast's, where
   *  deep violet is 1.7:1 on the dark card. None elsewhere. */
  solidEdge: null as string | null,
  /** The login pitch's headline pink (the web's --accent, 2026-11-27). */
  accent: "#067059",
  mineBubble: "#6e31ff",
  mineText: "#ffffff",
  theirBubble: "#f0f0f3",
  theirText: "#111827",
  // Red TEXT (errors, "Kan ikke"): red-600 was 4.4:1 on the grey page.
  danger: "#b91c1c",
  // A red FILL with white on it (Button's destructive, a swipe's Slet), as the
  // web's --destructive-solid.
  dangerSolid: "#dc2626",
  onDanger: "#ffffff",
  scrim: "rgba(17,24,39,0.35)",
  menu: "#ffffff",
  // The reaction bar (post/Reactions) is `menu`, as the emoji drawer: its
  // shadow sets it apart. In dark mode a comment or bubble under it is that
  // same colour, and a soft shadow is lost on a dark page: a close dark halo
  // does it there. `barEdge` only without colour or with more contrast
  // (ui/useColourless).
  barShadow: "0 6px 16px rgba(0, 0, 0, 0.16)",
  barEdge: "rgba(0,0,0,0.4)",
  // A drawer's grab handle (Sheet): grey enough to see on the drawer in both schemes.
  handle: "#d1d5db",
  unreadDot: "#6e31ff",
  // Post chips (the web's grey / havgrøn / yellow): anonymous, a group
  // affiliation or broadcast, "Skjult".
  anon: "#374151",
  anonBg: "#f3f4f6",
  green: "#2b7e65",
  greenBg: "#e7f9f2",
  warn: "#a16207",
  warnBg: "#fef9c3",
  // RSVP, as on the web: each answer a tinted ground, its own text colour and a border.
  dangerBg: "#fef2f2",
  greenBorder: "#afe7d3",
  warnBorder: "#fde68a",
  dangerBorder: "#fecaca",
  primaryBorder: "#d1cffe",
  // "Kære <navn>" to a group DM's bot, in one colour where the web paints the
  // login hero's gradient (globals.css .theta-bot-address): violet on the
  // field and their bubble, amber on mine: amber-200 (the web's own end stop),
  // amber-100 in dark, whose lighter bubble no colour clears AA on (white is
  // ~4.5:1) — this is ~4:1, as near as the greeting can get.
  botAddress: "#5d17e0",
  mineBotAddress: "#fde68a",
  /**
   * Høj kontrast is on (OSO-1245): for what a colour cannot say — a link in
   * running text underlined, an unread row with a bar.
   */
  contrast: false as boolean,
};

const dark: typeof light = {
  bg: "#030712",
  surface: "#111827",
  surface2: "#1f2937",
  // gray-800 track, gray-700 chip.
  segTrack: "#1f2937",
  segChip: "#374151",
  // violet-950 at half strength.
  unreadRow: "rgba(30,27,75,0.5)",
  // A new comment's tint: a deep blue, so links (#a783ff) and grey text on it
  // pass AA (4.9 / 4.7:1). The web's #193951 was 4:1 under them.
  highlight: "#0a2856",
  searchMark: "#bae6fd",
  searchMarkText: "#030712",
  // An off switch you can see: 3:1 or more on the card and the grey fill.
  switchOff: "#6b7280",
  switchOn: "#6e31ff",
  field: "#1f2937",
  fieldBorder: "#374151",
  inputBorder: "#4b5563",
  ground: "#030712",
  card: "#111827",
  cardBorder: "#374151",
  fill: "#1f2937",
  feedEdge: "#4b5563",
  text: "#f9fafb",
  muted: "#9ca3af",
  // 4.5:1 or more on the page, a card and the grey fill (#1f2937: 4.7:1),
  // WCAG 1.4.3 (OSO-1339); it was #6b7280 (3.0:1 on the fill).
  subtle: "#8b93a1",
  placeholder: "#9ca3af",
  border: "rgba(255,255,255,0.1)",
  link: "#a783ff",
  primary: "#a783ff",
  primaryText: "#0b0b1a",
  // Solid: an 18% tint over the grey bubble put the @name's violet at 3.7:1;
  // on this it is 5.6:1 on any ground. Høj kontrast's #27046a is a step stronger.
  primaryMuted: "#1a1944",
  primarySolid: "#6e31ff",
  solidEdge: null,
  accent: "#4ab194", // havgroen-400, as the web's dark --accent
  // White on violet-500 was 4.5:1; this keeps the hue at 5.3:1.
  mineBubble: "#5558e8",
  mineText: "#ffffff",
  theirBubble: "#1f2937",
  theirText: "#f9fafb",
  danger: "#f87171",
  // A deep red under white, as the web's dark --destructive-solid (6.5:1).
  dangerSolid: "#b91c1c",
  onDanger: "#ffffff",
  scrim: "rgba(0,0,0,0.5)",
  menu: "#1f2937",
  barShadow: "0 0 2px 2px rgba(0, 0, 0, 0.55), 0 8px 24px 6px rgba(0, 0, 0, 0.7)",
  barEdge: "rgba(255,255,255,0.6)",
  handle: "#4b5563",
  unreadDot: "#a783ff",
  anon: "#d1d5db",
  anonBg: "rgba(55,65,81,0.5)",
  green: "#afe7d3",
  greenBg: "rgba(6,78,59,0.6)",
  warn: "#facc15",
  warnBg: "rgba(113,63,18,0.3)",
  dangerBg: "rgba(127,29,29,0.35)",
  greenBorder: "#166534",
  warnBorder: "#92400e",
  dangerBorder: "#991b1b",
  primaryBorder: "#3c04c8",
  botAddress: "#c084fc",
  mineBotAddress: "#fef3c7",
  contrast: false,
};

export type Theme = typeof light;

/**
 * HØJ KONTRAST (OSO-1245), over either scheme — the web's `.high-contrast`
 * blocks (next-app/app/globals.css). All text is the one ink, pure black on
 * light and pure white on dark, grey text included (OSO-1300), all but a
 * placeholder, which stays an AA grey so it does not read as typed text; borders and edges become lines you
 * can see; the pale grounds that carry a state go a step stronger, and their
 * ink and borders with them. scripts/check-appearance.cjs holds the ratios.
 */
const lightContrast: Theme = {
  ...light,
  // All text is the one ink, pure black: no grey levels left (OSO-1300).
  text: "#000000",
  theirText: "#000000",
  muted: "#000000",
  subtle: "#000000",
  // A placeholder alone stays grey (AA), or it would read as typed text.
  placeholder: "#4b5563",
  border: "#6b7280",
  cardBorder: "#6b7280",
  feedEdge: "#6b7280",
  fieldBorder: "#6b7280",
  inputBorder: "#6b7280",
  switchOff: "#6b7280",
  handle: "#6b7280",
  link: "#3c04c8",
  primary: "#3c04c8",
  primaryMuted: "#e6e5ff",
  primarySolid: "#3c04c8",
  accent: "#014e3d", // havgroen-900: 7.7:1, as the web's high-contrast --accent
  primaryBorder: "#6e31ff",
  unreadRow: "#d1cffe",
  highlight: "#bae6fd",
  searchMark: "#7dd3fc",
  searchMarkText: "#030712",
  anon: "#111827",
  anonBg: "#e5e7eb",
  green: "#014e3d",
  greenBg: "#d3f4e8",
  greenBorder: "#2b7e65",
  warn: "#713f12",
  warnBg: "#fef08a",
  warnBorder: "#a16207",
  // Red text past 7:1, on its own box too, as the web's Høj kontrast.
  danger: "#7f1d1d",
  dangerBg: "#fee2e2",
  dangerBorder: "#dc2626",
  // White on red-800 at 8.3:1; red-600 was 4.8:1.
  dangerSolid: "#991b1b",
  // Your own bubble at violet-800 (white 10.3:1, as the web's), and the bot
  // greeting at 7:1 or more on both bubbles.
  mineBubble: "#3c04c8",
  botAddress: "#3c04c8",
  contrast: true,
};

const darkContrast: Theme = {
  ...dark,
  text: "#ffffff",
  theirText: "#ffffff",
  muted: "#ffffff",
  subtle: "#ffffff",
  placeholder: "#9ca3af",
  border: "#9ca3af",
  cardBorder: "#9ca3af",
  feedEdge: "#9ca3af",
  fieldBorder: "#9ca3af",
  inputBorder: "#9ca3af",
  switchOff: "#9ca3af",
  handle: "#9ca3af",
  link: "#b4affe",
  primary: "#b4affe",
  primaryMuted: "#27046a",
  primarySolid: "#3c04c8",
  accent: "#66cbad", // havgroen-300: 8:1, as the web's
  primaryBorder: "#a783ff",
  unreadRow: "#40189d",
  // The web's .dark.high-contrast --highlight-muted.
  highlight: "#0c4a6e",
  searchMark: "#bae6fd",
  searchMarkText: "#030712",
  anon: "#f3f4f6",
  anonBg: "#374151",
  green: "#d3f4e8",
  greenBg: "#014e3d",
  greenBorder: "#66cbad",
  warn: "#fef9c3",
  warnBg: "#713f12",
  warnBorder: "#facc15",
  // Red text past 7:1, on dangerBg (#7f1d1d) too, as the web's Høj kontrast.
  danger: "#fee2e2",
  dangerBg: "#7f1d1d",
  dangerBorder: "#f87171",
  // White on red-800 at 8.3:1; red-700 was 6.5:1.
  dangerSolid: "#991b1b",
  // White on violet-800 at 10.3:1 (the light bubble was 5.3:1); the greeting
  // 7.3:1 on their bubble, amber-100 9.2:1 on mine.
  mineBubble: "#3c04c8",
  botAddress: "#b4affe",
  // Deep violet and dark red are under 3:1 on the dark grounds, so a button,
  // your own bubble and the send button get an edge in the text colour.
  solidEdge: "#ffffff",
  contrast: true,
};

/** One of the four: light or dark, with or without Høj kontrast. */
export function palette(isDark: boolean, contrast: boolean): Theme {
  if (isDark) return contrast ? darkContrast : dark;
  return contrast ? lightContrast : light;
}

export function useTheme(): Theme {
  return palette(useColorScheme() === "dark", useLook().contrast);
}

/** Messenger's six, in its order. */
export const QUICK_REACTIONS = ["❤️", "😂", "😮", "😢", "😡", "👍"];

/** The least a tap target is across (OSO-1339): Android's 48 dp, above Apple's 44 pt. */
export const TAP_TARGET = 48;
