/**
 * WHAT AN EMOJI IS, ONCE
 *
 * A reaction's `emoji` is either a literal unicode character ("👍") or a
 * lowercase shortcode naming one of the post's own group's custom emoji
 * ("gnf_logo"). The plugin expressed that in `Theta::EmojiReaction`, shared by
 * its two reaction managers; it is shared here for the same reason — DM
 * message reactions (`src/routes/dms.ts`) validate the same way and differ
 * only in WHICH groups a shortcode may be resolved against.
 */

export const MAX_EMOJI_LENGTH = 50;

/**
 * Custom shortcodes are lowercase ascii, 2-50 characters — the same rule the
 * `custom_emojis_shortcode_format` CHECK constraint enforces. Anything else is
 * treated as a literal unicode character, not a shortcode to resolve.
 */
export const CUSTOM_SHORTCODE_RE = /^[a-z0-9_-]{2,50}$/;

export function isCustomShortcode(emoji: string): boolean {
  return CUSTOM_SHORTCODE_RE.test(emoji);
}

/**
 * NOTHING TO SEE (OSO-1242). A variation selector (U+FE0E/FE0F) or a joiner
 * (U+200D) on its own is a valid string and an invisible "emoji": one came in
 * as a DM reaction, split off "❤️", and the quick bar drew it as an empty slot
 * from then on (it is in the reactor's frequencies). Refused like an empty one,
 * with every other character that draws nothing (zero-width space, the other
 * variation selectors, tags, …): Unicode's Default_Ignorable_Code_Point.
 */
export function isBlankEmoji(emoji: string): boolean {
  return /^[\p{Default_Ignorable_Code_Point}\p{White_Space}]*$/u.test(emoji);
}

/**
 * `:niels:` IS NOT A SHORTCODE ON THE WIRE, and it used to be accepted.
 *
 * The colons keep it out of `CUSTOM_SHORTCODE_RE`, so it fell through to the
 * "anything else is a literal unicode character" branch above and was STORED
 * verbatim — then rendered as a broken twemoji image. It is also the form a
 * person or a script guesses first, and the failure is purely visual, which is
 * how it survived to OSO-485.
 *
 * REFUSED, not normalised, because the emoji string is an IDENTITY and not a
 * label: it is a column of `message_reactions_unique (message, user, emoji)`
 * and it is the path segment `DELETE /messages/{id}/reactions/{emoji}`
 * addresses. Two accepted spellings for one value means the row a client
 * removes depends on which spelling it happens to have kept, and every reader
 * of the column has to know both. A 422 says what to send instead, once.
 *
 * The test is the character anywhere, not just the wrapped form: the only
 * ASCII inside a unicode emoji sequence is `#`, `*` and the digits (keycaps),
 * so a colon can never be part of a legitimate value on either path.
 */
export function containsColon(emoji: string): boolean {
  return emoji.includes(":");
}

/**
 * Shortcodes reserved because a standard emoji already answers to them.
 *
 * Ported verbatim from `Theta::CustomEmoji::RESERVED_SHORTCODES`. It is a
 * curated list rather than a complete one, and that is fine: its whole job is
 * to stop a group shadowing the names people actually type, and the frontend
 * shows `reason: "standard_conflict"` when it fires
 * (next-app/lib/types.ts#ShortcodeCheckResponse).
 */
export const RESERVED_SHORTCODES: ReadonlySet<string> = new Set(
  `smile grin laugh wink blush heart hearts love thumbsup thumbsdown
   ok_hand wave clap pray fire star stars sun moon cloud rain
   100 1234 eyes eye ear nose mouth tongue
   angry rage cry sob worried confused flushed disappointed relieved
   scream fearful cold_sweat sweat yum mask sunglasses sleeping
   poop ghost skull alien robot cat dog mouse hamster rabbit fox bear
   panda koala tiger lion cow pig frog monkey chicken penguin bird
   fish whale dolphin octopus bug butterfly snail
   rose tulip sunflower hibiscus cherry_blossom
   apple banana grapes watermelon strawberry peach lemon
   pizza burger fries hotdog popcorn egg coffee tea beer wine
   football basketball soccer baseball tennis volleyball
   car bus truck bike airplane rocket ship
   house office school hospital church
   phone computer keyboard mouse_computer camera
   book pencil pen memo calendar clock watch
   lock key bell bookmark flag
   warning stop no_entry check cross question exclamation
   red_circle orange_circle yellow_circle green_circle blue_circle purple_circle
   red_square orange_square yellow_square green_square blue_square purple_square
   white_check_mark ballot_box_with_check heavy_check_mark x
   plus minus multiply divide equals
   arrow_up arrow_down arrow_left arrow_right
   point_up point_down point_left point_right
   tada confetti_ball party_popper sparkles glitter
   gift ribbon trophy medal crown gem
   music_note musical_note notes headphones microphone
   art palette paintbrush frame_with_picture
   bulb flashlight candle lamp
   hammer wrench gear nut_and_bolt
   smiley grinning kissing_heart heart_eyes stuck_out_tongue_winking_eye
   raised_hands muscle v peace_hand
   thinking smirk unamused rolling_eyes
   joy rofl slightly_smiling_face upside_down_face
   hugging kissing_closed_eyes stuck_out_tongue
   money_mouth_face nerd_face
   see_no_evil hear_no_evil speak_no_evil
   hankey poo
   +1 -1`
    .split(/\s+/)
    .filter(Boolean),
);

export function conflictsWithStandard(shortcode: string): boolean {
  return RESERVED_SHORTCODES.has(shortcode.trim().toLowerCase());
}

/** The plugin normalised on the way in: strip, downcase. */
export function normaliseShortcode(raw: string): string {
  return raw.trim().toLowerCase();
}

/**
 * An emoji's image URL is a MEDIA URL now — `mediaUrl()` in
 * `src/modules/media/url.ts`, built in `src/data/reactions.ts#customEmojiMap`
 * where the upload id is already in hand. The `uploadUrl()` re-export that
 * used to live here is gone with the last of its callers: a custom emoji is
 * group content and its image is authorized like any other (a private group's
 * emoji is not public).
 */
