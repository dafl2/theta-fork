import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { config } from "../config.ts";
import {
  MEDIA_URL_PATTERN,
  MEDIA_V1_PREFIX,
  signatureExpiry,
  verifyMediaSignature,
} from "../modules/media/sign-url.ts";

/**
 * `?ifChanged=` STATE TOKENS — spec §1.10 / D12
 *
 * Nine reads are declared pollable. Each accepts `?ifChanged=<state>` and, when
 * nothing it renders has changed, answers
 * `200 {data:null, meta:{unchanged:true, state, pollAfterMs}}` instead of the
 * document.
 *
 * The rule, which §1.10 names as the thing most likely to be got wrong:
 * **anything the document renders must move the token.** A post whose reaction
 * count changed has an unchanged `updatedAt`; a token built from `updatedAt`
 * therefore freezes a UI that looks alive, invisibly — no error, no log line,
 * just a screen that quietly stops updating.
 *
 * Two ways to build a token, and when each is correct:
 *  1. `stateOfPayload(document)` — hash the SERIALIZED DOCUMENT. Completeness
 *     is then not a claim anybody has to maintain: if a rendered field moves,
 *     the hash moves, because the field IS the input. Correct when producing
 *     the document is cheap, which is what makes it right for `GET /me` (two
 *     counters and the viewer's own row).
 *  2. A FINGERPRINT QUERY — `max(bumpedAt)`, row counts, reaction max/count —
 *     for reads where producing the document is the expensive part (the feed,
 *     a comment tree), where hashing the payload would defeat the purpose.
 *     Those tokens must enumerate every rendered element by hand, and §3.6
 *     requires a test per read that mutates each element in turn.
 *
 * Do not mix them on one read. A token is opaque and its INPUTS are the
 * contract; changing which inputs a read uses invalidates every client's
 * stored token, which is harmless (one extra full response) but should be a
 * decision rather than an accident.
 *
 * The third input nobody enumerated is the credential in the URL. D16 made
 * `Attachment.url` carry `?exp=&sig=`, which made the RESPONSE time-dependent
 * without making the TOKEN time-dependent, and §1.10's rule covers everything
 * the response renders — the URL included. Reproduced end to end: a client
 * polls an idle DM thread, is told `unchanged` with the same token for an hour,
 * and every image in it turns into a broken image the moment
 * `verifyMediaSignature` starts refusing the `exp` the client is still holding.
 * Nothing ever tells it to re-read, because nothing about the CONTENT moved.
 *
 * The obvious fix is worse than the bug: mixing `signatureExpiry()` into every
 * token makes every pollable read answer "changed" once per window, for every
 * client on the site, at the same instant — a synchronised stampede on the
 * hour, on exactly the reads (feeds, threads) whose whole point is that the
 * conditional answer is cheap. It also defeats the conditional read for a page
 * of PUBLIC media, which has no credential and no clock at all.
 *
 * So the token carries the payload's own deadline, and only when it has one:
 *
 *      st_<16 hex>                 a response with nothing in it to expire
 *      st_<16 hex>.<exp>-<nonce>   …and the deadline its media imposes
 *
 *   * The hash half is over the document with the credential REDACTED
 *     (`canonicalJson`), so re-minting a signature does not move it. The path
 *     `/api/v1/media/<id>/<variant>` stays in the hash: an attachment being
 *     added or removed still moves the token, as it must.
 *   * The `.exp` half is read back on the next poll and compared to the clock.
 *     A client's token therefore expires when THE PAYLOAD IT IS HOLDING is
 *     about to, not when a global clock ticks.
 *   * The comparison happens `refreshLead()` seconds EARLY, and that lead is
 *     derived from THE WHOLE TOKEN — the `-<nonce>` included, which is minted
 *     fresh on every full response. The nonce is the only thing that differs
 *     between two clients holding a BYTE-IDENTICAL document; without it they
 *     share a token, hence a lead, hence one refresh instant. See
 *     `refreshLead`.
 *
 * Public-tier media gets a deadline too — OSO-415. A public URL does not
 * expire, but THE TIER UNDERNEATH IT CAN BE REVOKED: flip a group from public
 * to secret and every unsigned URL its feed published starts 404ing, because
 * the bytes are protected tier now and the bare path is refused. Nobody has to
 * post for that to happen, so no content mark moves, so the 1 Hz poll keeps
 * answering `unchanged` with the same token and the client renders broken
 * images until something unrelated changes the feed. Reproduced live during the
 * batch-6 review with `MEDIA_PUBLIC_CACHE_TTL_SECONDS=0`, and recorded as
 * known-open in `3e989fc`.
 *
 * NO FINGERPRINT CAN SEE THIS. The tier is a property of the UPLOAD's group,
 * not of the rows a feed's marks watch, and the home feed renders cards from
 * groups it never names — so "add the privacy level to the fingerprint" fixes
 * one read and leaves the rest. The wrong step is the INFERENCE: "no credential
 * in the payload" was read as "nothing in this payload can stop working", and
 * it only ever meant "nothing in it expires on a clock".
 *
 * So a payload carrying a bare media address gets the deadline a signed one
 * would have got: `signatureExpiry()`, i.e. between one and two windows out,
 * rounded to the window exactly as a signature is. The properties that makes
 * true are the ones `refreshLead` already relies on — at most one full re-read
 * per client per window, spread uniformly across it — so the cost is what the
 * protected tier has been paying since `3e989fc`.
 *
 * The bound is not "one window": `signatureExpiry()` is up to TWO windows out
 * and `refreshLead` subtracts at least `window/8`, so the worst case is
 * `2W - W/8` — 6750 s, or one hour fifty-two minutes, at the 3600 s default.
 * That is a BOUND where there was none. It is not a repair, and nothing
 * user-facing should promise one.
 *
 * Only a fingerprint-state read needs the public arm — `hashesTheDocument`.
 * A read whose content state is `stateOfPayload(document)` REBUILDS the whole
 * document on every poll and hashes it. For such a read, a public URL cannot
 * die while the token still hits — by two separate arguments, one per kind of
 * media on the wire, and both have to hold:
 *
 *   1. EVERY SERIALIZER THAT CAN SIGN asks `mediaRepo.publicTierFor` for the
 *      bit (`mediaUrlV1`'s `isPublic`), so a revoked tier turns a bare URL
 *      into a signed one and `canonicalJson` hashes those two differently on
 *      purpose — see the note in it. Group and event covers, attachments,
 *      documents and custom emoji are all this case.
 *   2. AN AVATAR NEVER SIGNS — `http/serialize.ts#avatarObject` emits a bare
 *      address unconditionally — so argument 1 says nothing about it. It does
 *      not have to: `data/media.ts`'s reference table gives
 *      `users.avatar_upload_id` NO predicate, so an upload an avatar points at
 *      is public tier for everybody. That stops being true only when the
 *      reference is REMOVED, and removing it changes the address the serializer
 *      emits (another upload's, or a letter avatar), which moves the hash.
 *
 * So such a read already satisfies §1.10 for the public tier with no deadline
 * at all, and its only lag is the tier CACHE in argument 1 —
 * `MEDIA_PUBLIC_CACHE_TTL_SECONDS`, 60 s by default — which every serializer
 * on the site already lives with.
 *
 * `GET /me`, `GET /notifications` and `GET /broadcasts/{id}` are those reads
 * and they pass `{hashesTheDocument: true}`. It is worth the flag: the only
 * media any of the three carries is an AVATAR — `buildMe` emits `avatar` and
 * nothing else, and the group stanza in a notification and in a broadcast is
 * `groupSummary` (`{id, slug, name}`), which has no cover in it — and these
 * are the fastest polls on the surface (`/broadcasts/{id}` 1 s while a send is
 * running, `/notifications` 5 s, `/me` 10 s). A public-tier deadline would buy
 * them a 60-second improvement in exchange for a full re-read per client per
 * window, forever. Do not add "and a cover" to that list without re-reading the
 * serializers: an earlier draft claimed one and it survived two review rounds,
 * because it is the kind of sentence nobody re-derives.
 *
 * The fingerprint reads — the feed, a group's posts, a DM thread — see none of
 * this. Their marks watch ROWS, and neither a group's privacy switch nor an
 * author replacing their avatar touches one, so the stale URL survives every
 * poll. They keep the public arm; it is what OSO-415 is about.
 *
 * A document with no media address at all still gets no suffix and still polls
 * forever, which for that document is genuinely correct: there is no tier to
 * revoke.
 *
 * A token is still opaque to the client — the suffix is server-side structure,
 * `meta.state` is still `z.string()`, and a token from an older deploy simply
 * MISSES and produces the full document, which is what §1.10 requires of any
 * unrecognised value.
 */

/** The `st_` prefix makes a token recognisable in a log and in a URL. */
const PREFIX = "st_";

/**
 * A stable token over an arbitrary value.
 *
 * `JSON.stringify` is deterministic for the objects our serializers build,
 * because they are constructed key-by-key in source order rather than by
 * spreading a database row — two responses with the same content therefore
 * hash the same. 16 hex characters is 64 bits: a collision is a stale screen,
 * not a security failure, and 64 bits makes it not happen.
 */
export function stateOfPayload(value: unknown): string {
  const digest = createHash("sha256").update(canonicalJson(value)).digest("hex");
  return PREFIX + digest.slice(0, 16);
}

/**
 * The document as the token sees it: the media CREDENTIAL redacted, the media
 * ADDRESS kept.
 *
 * Without this, `stateOfPayload` on any document carrying protected media is
 * already a clock — `GET /me` and `GET /notifications` hash the whole payload,
 * so a re-minted `sig` moved their tokens once per window for every client
 * simultaneously. That was not a correctness bug (the client did re-read) but
 * it is exactly the stampede this file refuses to introduce on the feeds, and
 * it is fixed by the same line: the expiry is tracked as a DEADLINE, once,
 * rather than smeared through the hash of every field that happens to quote it.
 */
function canonicalJson(value: unknown): string {
  return JSON.stringify(value ?? null).replace(
    MEDIA_URL_PATTERN,
    (match: string, id: string, variant: string, exp: string | undefined) =>
      // A public-tier URL is left ALONE: it and the signed form must hash
      // differently, or a group flipping tier would not move the hash even on
      // the branch that rebuilds the document.
      exp === undefined ? match : `${MEDIA_V1_PREFIX}/${id}/${variant}?signed`,
  );
}

/** A token from named parts, for the fingerprint-query kind of pollable read. */
export function stateOfParts(...parts: (string | number | null | undefined)[]): string {
  return stateOfPayload(parts.map((p) => (p == null ? "" : String(p))).join("|"));
}

/**
 * The query parameter, to be merged into a pollable read's querystring schema.
 *
 * It is a plain string rather than a pattern-checked one on purpose: a token
 * from an older deploy, or a garbage value, must simply MISS and produce the
 * full document. A 400 on a stale token would turn a server-side change into
 * a client-side error.
 */
export const IfChangedQuery = z.object({
  ifChanged: z.string().optional(),
});

/* The media-deadline half of a token. */

/**
 * The separator. `.` cannot occur in `st_<hex>`, so `lastIndexOf` splits a
 * token unambiguously and a suffix-less token from an older deploy still
 * parses (as "no deadline") instead of erroring.
 */
const DEADLINE = ".";

/**
 * The separator before the ANTI-STAMPEDE NONCE, minted fresh on every full
 * response. `-` cannot occur in `st_<hex>` or in the decimal `exp` between
 * them, so it splits unambiguously, and a nonce-less token from an older
 * deploy still parses. See `refreshLead` for what the nonce buys.
 */
const NONCE = "-";

/** How a caller's content state is built — see `mediaDeadline`. */
export interface DeadlineOptions {
  /**
   * TRUE when the content state is `stateOfPayload(document)`, i.e. the very
   * document passed here. Such a read sees a tier flip in its own hash, so it
   * takes no PUBLIC-tier deadline. Fingerprint-state reads must leave this
   * `false`: their marks watch rows and a tier flip touches none.
   */
  hashesTheDocument?: boolean;
}

/**
 * THE DEADLINE THE MEDIA IN A DOCUMENT IMPOSES, or `null` when it holds none.
 *
 * Two sources, and the earliest wins:
 *
 *   * a signed URL's own verified `exp` — when the credential stops being
 *     accepted, and the reason this suffix exists at all;
 *   * a bare, public-tier media address — `signatureExpiry()`, because that
 *     address depends on a tier a privacy switch can revoke without moving
 *     anything a fingerprint watches. See the OSO-415 section in this file's
 *     header for why that is not fixable at the fingerprint.
 *
 * It scans the serialized document rather than taking a list of fields from the
 * caller so that completeness is not a claim anybody maintains: a serializer
 * that grows a new media field grows the deadline with it. The cost is one
 * `JSON.stringify` on the branch that has ALREADY decided to build and send the
 * document — never on the `unchanged` branch, which is the branch the
 * conditional read exists to make cheap.
 *
 * "Earliest" rather than "the current window" because the deadline that
 * matters is the payload's, not the clock's. Every URL in one freshly built
 * document shares one `exp` today (`signatureExpiry` rounds to the window, so
 * that byte-identity is deliberate); taking the minimum is what keeps this
 * true if a future builder ever mints a shorter-lived URL.
 *
 * `hashesTheDocument` turns the SECOND source off, and only the second: the
 * caller is telling us its content state is `stateOfPayload(document)`, so a
 * tier flip already moves its token by itself. A SIGNED URL's own `exp` is
 * still taken — `canonicalJson` redacts the credential precisely so that
 * re-minting it does NOT move the hash, which means the hash cannot see that
 * deadline either.
 */
export function mediaDeadline(
  document: unknown,
  { hashesTheDocument = false }: DeadlineOptions = {},
): number | null {
  const json = JSON.stringify(document ?? null);
  let earliest: number | null = null;
  const take = (exp: number): void => {
    if (earliest == null || exp < earliest) earliest = exp;
  };

  for (const match of json.matchAll(MEDIA_URL_PATTERN)) {
    /**
     * NO USABLE CREDENTIAL IN THE URL: treated as a public-tier address and
     * deadlined at the window.
     *
     * This arm is wider than "the serializer emitted a bare path". The
     * credential group is optional, so anything that fails to match it as a
     * WHOLE lands here with the bare path: a pasted `/api/v1/media/1/full`, but
     * equally `…?exp=abc&sig=x`, `…?exp=1000&sig=` with an empty signature, an
     * `&amp;`-escaped copy of a real signed URL, and an `exp` of more than 15
     * digits. A post body is attacker-controlled text, so assume all of them
     * occur.
     *
     * That is bounded rather than hoped: this arm only ever yields
     * `signatureExpiry()`, the LATEST deadline anything on this surface can
     * have, and `take` keeps the MINIMUM. So a string in a post body can only
     * ADD a deadline to a document that had none — one extra full re-read per
     * window for that feed's viewers, the rate every protected-tier payload
     * already pays — and can never SHORTEN the deadline a real signed URL in
     * the same document imposes. Shortening is the attack that would matter,
     * because it turns the conditional read off.
     */
    if (match[3] === undefined || match[4] === undefined) {
      if (!hashesTheDocument) take(signatureExpiry());
      continue;
    }

    const exp = Number(match[3]);
    if (!Number.isSafeInteger(exp) || exp <= 0) continue;
    /**
     * A credential is checked before it is believed. A post body is
     * attacker-controlled text: without this, any member could paste
     * `/api/v1/media/1/full?exp=1&sig=x` into a post and every viewer of that
     * feed would get a token already past its deadline — a conditional read
     * that misses on every poll, at 1 Hz per viewer.
     *
     * A WELL-FORMED credential that does not verify sets no deadline at all and
     * does not fall back to the public arm above: it is a deliberate claim
     * about a URL this service never published, so it says nothing about any
     * tier either. A MALFORMED one does reach the public arm, because the
     * regex's credential group is optional and a broken credential simply fails
     * it — bounded, as stated there.
     */
    if (!verifyMediaSignature(Number(match[1]), match[2]!, exp, match[4])) {
      continue;
    }
    take(exp);
  }
  return earliest;
}

/**
 * The token to publish with a document: the content state, plus the deadline
 * the document's media impose when it carries any.
 *
 * Call it on the branch that SENDS a document. The `unchanged` branch must
 * echo the token the CLIENT sent instead — see `stateHit`.
 */
export function stateWithMedia(
  state: string,
  document: unknown,
  options: DeadlineOptions = {},
): string {
  const exp = mediaDeadline(document, options);
  if (exp == null) return state;
  /**
   * THE NONCE IS WHY THIS FUNCTION IS NOT PURE. Two clients handed the same
   * document — every anonymous viewer of a public group's feed, whose content
   * state is built from `request.viewer.id ?? 0` — would otherwise hold a
   * byte-identical token, and `refreshLead` is a function of the token, so
   * they would refresh in the same second. 24 bits of fresh randomness is the
   * only thing that tells them apart, and it costs one `randomBytes(3)` on the
   * branch that has already decided to serialize and send a whole document.
   */
  return `${state}${DEADLINE}${exp}${NONCE}${randomBytes(3).toString("hex")}`;
}

/** A token split into its content half and its deadline, if it has one. */
function splitState(token: string): { content: string; exp: number | null } {
  const at = token.lastIndexOf(DEADLINE);
  if (at === -1) return { content: token, exp: null };
  const suffix = token.slice(at + 1);
  const nonce = suffix.indexOf(NONCE);
  const exp = Number(nonce === -1 ? suffix : suffix.slice(0, nonce));
  if (!Number.isSafeInteger(exp) || exp <= 0) return { content: token, exp: null };
  return { content: token.slice(0, at), exp };
}

/**
 * How early a token gives up on its payload — the anti-stampede, and the reason
 * this is not just `exp <= now`.
 *
 * A signed URL is minted with between one and two windows of life
 * (`signatureExpiry` goes two window boundaries out). That surplus is the room
 * this uses: a token declares itself stale `lead` seconds before its payload's
 * `exp`, where `lead` is a stable function of THE TOKEN — so two clients
 * refresh at two different instants, and the refreshes of a whole site spread
 * uniformly across the window instead of landing on the hour together.
 *
 * A function of the token only spreads clients holding DIFFERENT tokens, which
 * is why `stateWithMedia` mints a nonce into every one. The content state of
 * `GET /groups/{ref}/posts` is a fingerprint over `request.viewer.id ?? 0`, so
 * every ANONYMOUS viewer of a public group shares one; the `exp` is rounded to
 * the window, so they share that too. Without the nonce the whole anonymous
 * readership of a popular public group would hold one token and re-read in one
 * second, once per window.
 *
 * Two properties, both load-bearing (`test/api-v1-media-urls.test.ts` asserts
 * them over a thousand tokens at the production window):
 *
 *  1. `lead >= 1` whenever the window allows one — so the client is told to
 *     re-read while the URLs it is holding STILL FETCH, never after. At the
 *     3600 s default the floor is 450 s, comfortably more than any
 *     `pollAfterMs` on the surface (10 s) plus the fetch.
 *  2. `lead <= window - 1` — so the refresh instant, `exp - lead`, always
 *     falls in a LATER window than the one that minted the payload
 *     (`exp - lead > exp - window`, and `exp` is two boundaries out). Without
 *     that ceiling a client could re-read, be handed the same window's `exp`
 *     back, and find itself due again immediately: a poll loop that returns
 *     the full document every second for the rest of the hour. The ceiling is
 *     what makes "at most one full re-read per window per client" a theorem
 *     rather than a hope.
 *
 * THE PARENTHESIS IN 2 IS A LOAD-BEARING PREMISE, not an aside: the theorem
 * needs life at mint to EXCEED one window, and `signatureExpiry` used to hand
 * back exactly one window on the first second of each — see the long note on
 * it in `modules/media/sign-url.ts`. Where that held, a token minted at second
 * `s` had `exp - lead == s + 1`, so the client's very next poll missed. It is
 * why "an immediate poll is still a hit" was flaky in
 * `test/api-v1-media-urls.test.ts`, and it is asserted there directly now.
 */
function refreshLead(token: string): number {
  const window = config().MEDIA_SIGNED_WINDOW_SECONDS;
  const max = Math.max(0, window - 1);
  const min = Math.min(max, Math.max(1, Math.floor(window / 8)));
  const span = max - min + 1;
  const h = parseInt(
    createHash("sha256").update(token).digest("hex").slice(0, 8),
    16,
  );
  return min + (h % span);
}

/** The instant a token stops being usable, for a test and for a log line. */
export function stateRefreshAt(token: string): number | null {
  const { exp } = splitState(token);
  return exp == null ? null : exp - refreshLead(token);
}

/**
 * MAY THIS CONDITIONAL READ ANSWER `unchanged`?
 *
 * `sent` is the client's `?ifChanged=`; `content` is the freshly computed
 * content state — the fingerprint hash, or `stateOfPayload(document)` — WITHOUT
 * a deadline suffix, because the fresh side's deadline is not the one that
 * matters. The client is holding ITS payload, and it is that payload's URLs
 * that are about to be refused.
 *
 * The `unchanged` branch must echo `sent`, not `content`: echoing a
 * deadline-less token would throw away the deadline and put the client back in
 * the frozen state this whole mechanism exists to prevent.
 *
 * A token with no deadline never goes stale here, and `stateWithMedia` omits
 * the suffix in exactly two cases: a payload that names no media at all, and a
 * payload whose caller hashes the document itself and so watches the public
 * tier without help (`hashesTheDocument`). In both, "no deadline" means
 * "nothing here can be taken away without this read noticing" — never "this
 * document was cheap to build".
 */
export function stateHit(
  sent: string | undefined,
  content: string,
  now: number = Date.now(),
): boolean {
  if (sent === undefined) return false;
  const parsed = splitState(sent);
  if (parsed.content !== content) return false;
  if (parsed.exp == null) return true;
  return Math.floor(now / 1000) < parsed.exp - refreshLead(sent);
}
