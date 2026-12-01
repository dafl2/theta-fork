/**
 * A CODE ALREADY MAILED IS SHOWN AGAIN, NOT SENT AGAIN (Thea, 2026-11-28).
 * Back from "Tjek din mail" and on again used to mail a new code every time,
 * and five of those an hour per address meet the server's limit ("For mange
 * forsøg"). Now the step comes back with the code already in the inbox, as
 * long as nothing it was asked for has changed and the code still works.
 * "Send igen" always sends. Used by the website's login and sign-up and by the
 * app's (mobile/src/auth/LoginScreen.tsx).
 */

/** Under the server's 15 minutes (LOGIN_CODE_TTL_MINUTES), so a code shown again still works. */
export const CODE_REUSE_MS = 14 * 60_000;

/** What a code was mailed for (`key`: the address, and for a sign-up the whole form) and when. */
export type SentCode = { key: string; at: number };

export function codeStillGood(sent: SentCode | null, key: string, now = Date.now()): boolean {
  return sent !== null && sent.key === key && now - sent.at < CODE_REUSE_MS;
}

/** The key for a login code: the address as the server reads it. */
export const loginCodeKey = (email: string) => email.trim().toLowerCase();
