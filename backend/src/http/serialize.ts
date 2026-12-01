import { deletedPersonAvatarUrl, groupAvatarUrl, letterAvatarUrl, MEDIA_V1_PREFIX } from "../modules/media/sign-url.ts";
import { variantForSize } from "../modules/media/variants.ts";
import { colourIndexFor, glyphFor } from "../modules/uploads/letter-avatar.ts";

/**
 * The avatar, and nothing else.
 *
 * This file used to be the shared serializer toolkit for the `/theta/*` wire
 * format: `iso()` / `isoRequired()` (snake_case timestamps), `serializeUser()`
 * and `UserJson` (the repeated user stanza), `ANONYMOUS_USER`, `compact()`,
 * and `avatarTemplate()` — the `{size}`-placeholder URL. Step 4 deleted every
 * caller of all of them: `/api/v1` declares its shapes in `src/schemas/**`,
 * a Zod serializer needs no `compact()` because an optional field is declared
 * optional, and §1.11 replaced the placeholder template with three concrete
 * URLs.
 *
 * `avatarTemplate()` in particular could not have survived: its no-picture arm
 * minted `/letter_avatar_proxy/v4/letter/<x>/{size}.png`, and Step 4 deleted
 * that route (see the header of `src/routes/v1/uploads.ts`). A helper that
 * builds an address nothing serves is worse than no helper.
 *
 * What is left is the one function `/api/v1` actually calls, and the
 * conversation composite built from it (OSO-949).
 */

/** §1.11 fixes the three renditions at 48 / 96 / 256. */
const AVATAR_SIZES = [48, 96, 256] as const;

/**
 * The /api/v1 avatar: three concrete URLs, no `{size}` placeholder (§1.11).
 *
 * Both arms point inside /api/v1, and that is the whole point. They used to
 * point at `/theta/media/<id>/s48` and at
 * `/letter_avatar_proxy/v4/letter/<x>/48.png`. §2.14 deleted `/theta/*` at
 * Step 4 and took BOTH with it — including the letter-avatar arm, which is
 * what roughly half the user base gets. An /api/v1 avatar object whose URLs
 * die when the legacy surface does is not a contract; it is a countdown. Both
 * arms were moved onto `MEDIA_V1_PREFIX` BEFORE the deletion, which is why
 * Step 4 could delete the legacy routes without touching a single avatar.
 *
 * AVATARS ARE UNCONDITIONALLY PUBLIC TIER, so the upload arm is UNSIGNED and
 * needs no tier query. That is not an assumption made here: it is the first
 * row of the table in `src/data/media.ts` — `users.avatar_upload_id` carries
 * no predicate at all — argued there on the grounds that every user stanza
 * emits an avatar to every caller including anonymous ones, so the picture is
 * public data by construction. If that row ever grows a condition, this
 * function has to take a tier and every caller has to batch it; the mechanism
 * for that already exists (`mediaRepo.publicTierFor`).
 */
export function avatarObject(user: {
  /**
   * THE LABEL THE LETTER AVATAR IS DERIVED FROM — ruling O-21.
   *
   * Was `username`, which for a migrated account is an opaque number
   * (`10177`), so every letter avatar in the corpus said "1". It is the
   * DISPLAY NAME, resolved through `displayName()` before it gets here, so the
   * glyph is the first letter of what the person is actually called.
   */
  name: string;
  avatarUploadId: number | null;
}): { small: string; medium: string; large: string } {
  const [small, medium, large] = AVATAR_SIZES;
  if (user.avatarUploadId != null) {
    const id = user.avatarUploadId;
    // The variant segment, not a signature: an avatar is public tier, and
    // `variantForSize` throws at the CALL SITE for a size the allowlist cannot
    // render rather than producing a URL that 404s at request time.
    const url = (size: number): string =>
      `${MEDIA_V1_PREFIX}/${id}/${variantForSize(size)}`;
    return { small: url(small), medium: url(medium), large: url(large) };
  }
  // The glyph and colour the clients drew from this same name (OSO-949): the
  // server is now the only renderer, so the URL has to say both.
  const letter = glyphFor(user.name);
  const colour = colourIndexFor(user.name);
  return {
    small: letterAvatarUrl(letter, colour, small),
    medium: letterAvatarUrl(letter, colour, medium),
    large: letterAvatarUrl(letter, colour, large),
  };
}

type Face = Parameters<typeof avatarObject>[0];

/**
 * What a face IS, as one URL segment of a composite (`groupAvatarUrl`): the
 * photo's upload id, or the letter avatar's glyph and colour (`N.3`). The two
 * cannot be confused: the letter form always has its dot, an id never does.
 */
export function faceToken(user: Face): string {
  return user.avatarUploadId != null
    ? String(user.avatarUploadId)
    : `${glyphFor(user.name)}.${colourIndexFor(user.name)}`;
}

/**
 * Two faces as one avatar, the app's `GroupAvatar` drawn on the server: `back`
 * top-right, `front` bottom-left over it (OSO-949). See `groupAvatarUrl`.
 */
export function groupAvatarObject(
  front: Face,
  back: Face,
): { small: string; medium: string; large: string } {
  const [small, medium, large] = AVATAR_SIZES;
  const [a, b] = [faceToken(front), faceToken(back)];
  return {
    small: groupAvatarUrl(a, b, small),
    medium: groupAvatarUrl(a, b, medium),
    large: groupAvatarUrl(a, b, large),
  };
}

/** A deleted account's face (drizzle/0108): `deletedPersonAvatarPng`. */
export function deletedPersonAvatarObject(): { small: string; medium: string; large: string } {
  const [small, medium, large] = AVATAR_SIZES;
  return {
    small: deletedPersonAvatarUrl(small),
    medium: deletedPersonAvatarUrl(medium),
    large: deletedPersonAvatarUrl(large),
  };
}
