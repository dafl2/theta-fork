import { ApiError } from "../dm/transport";

/**
 * A pin the server refused (422 `pinOutsideDenmark`), as next-app/lib/errors
 * `pinProblem` reads it, from the app's ApiError, with the server's own sentence.
 */
export function pinProblem(e: unknown): { pin?: string } {
  const err = e instanceof ApiError ? (e.body as { error?: { code?: string; message?: string; fields?: { message?: string }[] } } | null)?.error : undefined;
  if (err?.code === "pinOutsideDenmark") return { pin: err.fields?.[0]?.message || err.message };
  return {};
}
