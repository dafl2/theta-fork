/**
 * Cause tagging for a render diff, over a FIXED vocabulary.
 *
 * The vocabulary is fixed on purpose: the point of the audit is to answer
 * "which of Discourse's cooking do we depend on", and that answer is only
 * usable if every residual difference lands in one of a small number of
 * buckets you can then rule in or out. A grab-bag of one-off labels would let
 * the long tail hide.
 *
 * `other` carries a free-form `detail` so the tail can be *reported* without
 * widening the vocabulary — the detail is diagnostic output, never a bucket
 * anything is decided on.
 */

export const CAUSES = [
  "mention",
  "emoji",
  "upload-image",
  "lightbox",
  "onebox",
  "poll",
  "quote",
  "bbcode",
  "link-attrs",
  "code-block",
  "list-structure",
  "paragraph",
  "entity",
  "other",
] as const;

export type Cause = (typeof CAUSES)[number];

export interface Tag {
  cause: Cause;
  /** Only set for `other`, and only for reporting. */
  detail?: string;
}

/** Text tokens are prefixed `#`, comments `!`, closes `</`, opens `<`. */
const isText = (t: string) => t.startsWith("#");

function has(tokens: string[], re: RegExp): boolean {
  return tokens.some((t) => re.test(t));
}

/** Unicode emoji, incl. the ZWJ sequences Discourse also replaces. */
const UNICODE_EMOJI =
  /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}\u{FE0F}\u{1F1E6}-\u{1F1FF}\u{2028}\u{203C}\u{2049}\u{20E3}\u{2122}\u{2139}]/u;

const SHORTCODE = /:[a-z0-9_+-]{2,}:/;

/**
 * Classify one hunk. Order is significance order, not convenience: a hunk that
 * involves an onebox is an onebox problem even though the onebox also contains
 * images, links and paragraphs.
 */
export function classify(hunk: { expected: string[]; actual: string[] }): Tag {
  const all = [...hunk.expected, ...hunk.actual];
  const exp = hunk.expected;

  // --- link decoration, checked FIRST --------------------------------------
  // A hunk of anchors with the same hrefs AND the same classes differs only in
  // decoration (rel, target, title). That has to be separated from a genuine
  // onebox gap before the onebox test runs, or every `rel` drift in the corpus
  // gets filed as "Discourse oneboxed something we did not" — which would be a
  // false alarm on 7% of the corpus. `rel` in this corpus is a fossil: 7,185
  // external anchors carry none at all, 3,275 carry `noopener`, and the live
  // cooker emits `noopener nofollow ugc`, because Discourse writes whatever
  // the setting said on the day the post was last cooked.
  if (all.every((t) => /^<\/?a\b/.test(t) || isText(t)) && has(all, /^<a\b/)) {
    const attr = (name: string) => (t: string) =>
      t.match(new RegExp(`(?:^|\\s)${name}=(\\S*)`))?.[1] ?? "";
    const setOf = (tokens: string[], name: string) =>
      new Set(tokens.filter((t) => t.startsWith("<a")).map(attr(name)));
    const same = (name: string) => {
      const e = setOf(exp, name);
      const a = setOf(hunk.actual, name);
      return e.size === a.size && [...e].every((v) => a.has(v));
    };
    if (same("href")) return same("class") ? { cause: "link-attrs" } : { cause: "onebox" };
  }

  // --- constructs Discourse builds that have no markdown equivalent ---------
  if (has(all, /class=[^ ]*\bpoll\b|data-poll-/)) return { cause: "poll" };
  if (has(all, /\bonebox\b/)) return { cause: "onebox" };
  if (has(all, /\blightbox\b|class=meta\b|class=filename\b|class=informations\b/)) {
    return { cause: "lightbox" };
  }
  if (has(all, /class=[^ ]*\bmention\b|\bmention-group\b|href=\/u\//)) {
    return { cause: "mention" };
  }
  if (has(all, /\bemoji\b|\bonly-emoji\b/) || (has(exp, /^#/) && has(exp, UNICODE_EMOJI))) {
    return { cause: "emoji" };
  }
  if (has(all, /src=[^ ]*(\/uploads\/|upload:\/\/)/)) return { cause: "upload-image" };
  if (has(all, /<blockquote|\bquote\b|data-username=/)) return { cause: "quote" };
  if (has(all, /<pre|<code|\blang-/)) return { cause: "code-block" };

  // --- structural shape ----------------------------------------------------
  if (has(all, /^<\/?(ul|ol|li)\b/)) return { cause: "list-structure" };

  if (has(all, /^<\/?(p|br)\b/)) return { cause: "paragraph" };

  // --- text-only differences ----------------------------------------------
  if (all.every(isText)) {
    const e = exp.join("").slice(1);
    const a = hunk.actual.join("").slice(1);
    if (/&[a-z#][a-z0-9]*;/i.test(e) !== /&[a-z#][a-z0-9]*;/i.test(a)) {
      return { cause: "entity" };
    }
    // Split typography by which markdown-it rule caused it: `smartquotes`
    // (curly quotes and apostrophes) or `replacements` (±, …, –, !!!! -> !!!).
    // They are separately switchable, and the decision differs between them.
    if (deQuotes(e) === deQuotes(a)) return { cause: "other", detail: "typography-quotes" };
    if (deTypographic(e) === deTypographic(a)) {
      return { cause: "other", detail: "typography-replacements" };
    }
    if (SHORTCODE.test(e) || SHORTCODE.test(a)) return { cause: "emoji" };
    if (UNICODE_EMOJI.test(e) || UNICODE_EMOJI.test(a)) return { cause: "emoji" };
    if (/\[\/?[a-z]+[\]=]/i.test(e) || /\[\/?[a-z]+[\]=]/i.test(a)) {
      return { cause: "bbcode" };
    }
    return { cause: "other", detail: `text: ${sample(e)} | ${sample(a)}` };
  }

  if (has(all, /\bhashtag/)) return { cause: "other", detail: "hashtag" };
  if (has(all, /<svg|<use|\bd-icon\b/)) return { cause: "other", detail: "d-icon svg" };
  if (has(all, /\battachment\b/)) return { cause: "other", detail: "attachment link" };
  if (has(all, /<audio|<source|<video/)) return { cause: "other", detail: "media element" };
  if (has(all, /<iframe/)) return { cause: "other", detail: "iframe" };
  if (has(all, /^<\/?(h[1-6])\b/)) return { cause: "other", detail: "heading" };
  if (has(all, /^<\/?(table|thead|tbody|tr|th|td)\b/)) return { cause: "other", detail: "table" };
  if (has(all, /^<\/?(span|div)\b/)) {
    return { cause: "other", detail: `wrapper ${tagsOf(all).join(",")}` };
  }

  return { cause: "other", detail: `tags ${tagsOf(all).join(",")}` };
}

/**
 * Undo markdown-it's `typographer` pass, so a hunk that differs ONLY by smart
 * punctuation can be told apart from a hunk where the words differ. Discourse
 * runs the cooker with `typographer: true` (`enable_markdown_typographer`);
 * we do not, and this is what makes that visible in the numbers.
 */
function deQuotes(text: string): string {
  return text.replace(/[‘’]/g, "'").replace(/[“”]/g, '"');
}

function deTypographic(text: string): string {
  return deQuotes(text)
    // The `replacements` rule collapses any run of three or more dots to one
    // ellipsis, so `.......` and `…` are the same hunk seen from two sides.
    .replace(/\.{3,}/g, "…")
    .replace(/—/g, "---")
    .replace(/–/g, "--")
    .replace(/±/g, "+-")
    .replace(/©/g, "(c)")
    .replace(/™/g, "(tm)")
    .replace(/®/g, "(r)")
    // The typographer also truncates runs of `!` and `?` to three.
    .replace(/([!?]){3,}/g, "$1$1$1");
}

function tagsOf(tokens: string[]): string[] {
  return [
    ...new Set(tokens.flatMap((t) => t.match(/^<\/?([a-z0-9]+)/)?.slice(1) ?? [])),
  ].sort();
}

function sample(text: string): string {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > 60 ? `${one.slice(0, 60)}…` : one;
}
