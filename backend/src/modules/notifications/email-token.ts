import { signWithKeyId, verifyWithKeyId } from "../../crypto/keys.ts";

/**
 * The footer link in a notification mail (OSO-924): `<userId>.<exp>.<kid>.<mac>`.
 * It opens only that member's email switches, so it is stateless (rotate the
 * `email-preferences` key to kill every link) and lives a year — an
 * unsubscribe link has to keep working in an old mail.
 */
export const EMAIL_TOKEN_TTL_SECONDS = 365 * 24 * 60 * 60;

function payload(userId: number, exp: number): string {
  return `email-preferences:${userId}:${exp}`;
}

export function emailPreferencesToken(userId: number, now = Date.now()): string {
  const exp = Math.floor(now / 1000) + EMAIL_TOKEN_TTL_SECONDS;
  return `${userId}.${exp}.${signWithKeyId("email-preferences", payload(userId, exp))}`;
}

/** The user id a token was minted for, or `null` — forged, expired and malformed alike. */
export function verifyEmailPreferencesToken(token: string, now = Date.now()): number | null {
  const match = /^(\d{1,16})\.(\d{1,12})\.(.+)$/.exec(token);
  if (!match) return null;
  const userId = Number(match[1]);
  const exp = Number(match[2]);
  if (!Number.isSafeInteger(userId) || userId <= 0) return null;
  if (exp <= Math.floor(now / 1000)) return null;
  return verifyWithKeyId("email-preferences", payload(userId, exp), match[3]!) ? userId : null;
}
