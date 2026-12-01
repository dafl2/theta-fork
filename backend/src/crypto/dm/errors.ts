/**
 * THE TWO WAYS DM CRYPTO FAILS, as types a caller can tell apart
 * (theta-internal/plans/superpowers/specs/2026-09-25-dm-encryption-design.md §5).
 *
 *  - `DmKeysUnavailableError`: a key cannot be had — OpenBao unreachable,
 *    sealed, or refusing us. A request answers 503 `dmUnavailable`
 *    (src/http/problems.ts) and writes nothing; a job fails and is retried.
 *    NEVER a plaintext fallback.
 *  - `DmOpenError`: one field will not open (tampered, AAD mismatch, not a
 *    sealed value). The reader renders a placeholder and the thread still
 *    loads — see `openText` in src/modules/dms/sealed.ts.
 *
 * Neither message ever carries key material, a wrapped key or plaintext.
 */
export class DmKeysUnavailableError extends Error {
  constructor(reason: string, options?: { cause?: unknown }) {
    super(`DM keys unavailable: ${reason}`, options);
    this.name = "DmKeysUnavailableError";
  }
}

export class DmOpenError extends Error {
  readonly reason: "format" | "auth";

  constructor(reason: "format" | "auth") {
    super(`DM field could not be opened (${reason})`);
    this.name = "DmOpenError";
    this.reason = reason;
  }
}
