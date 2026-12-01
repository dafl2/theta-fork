/**
 * A tolerant HTML tokeniser + the four normalisation levels the render audit
 * compares at.
 *
 * Deliberately hand-written rather than pulled from `htmlparser2`: that package
 * is only present transitively (via sanitize-html), and both inputs here are
 * machine-generated markup — Discourse's cooker and ours — so quoting is
 * regular and there is no tag soup to recover from. Sixty lines beats a
 * phantom dependency in a tool that has to keep running after a lockfile bump.
 */

export type Token =
  | { kind: "open"; name: string; attrs: Array<[string, string]>; raw: string }
  | { kind: "close"; name: string }
  | { kind: "text"; text: string }
  | { kind: "comment"; text: string };

/** Elements that never have a close tag, so a stream can be compared linearly. */
const VOID = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input",
  "link", "meta", "param", "source", "track", "wbr",
]);

/** Elements whose text content is verbatim and must not be whitespace-folded. */
export const PRESERVE_WHITESPACE = new Set(["pre", "code", "textarea"]);

const TAG_RE = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>|<!--([\s\S]*?)-->/g;
const ATTR_RE = /([^\s=/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]*)))?/g;

function parseAttrs(source: string): Array<[string, string]> {
  const attrs: Array<[string, string]> = [];
  ATTR_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = ATTR_RE.exec(source)) !== null) {
    const name = m[1];
    if (!name || name === "/") continue;
    attrs.push([name.toLowerCase(), m[2] ?? m[3] ?? m[4] ?? ""]);
  }
  return attrs;
}

export function tokenise(html: string): Token[] {
  const out: Token[] = [];
  let last = 0;
  TAG_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = TAG_RE.exec(html)) !== null) {
    if (m.index > last) out.push({ kind: "text", text: html.slice(last, m.index) });
    last = TAG_RE.lastIndex;
    if (m[4] !== undefined) {
      out.push({ kind: "comment", text: m[4] });
      continue;
    }
    const name = (m[2] as string).toLowerCase();
    if (m[1] === "/") {
      out.push({ kind: "close", name });
    } else {
      out.push({ kind: "open", name, attrs: parseAttrs(m[3] ?? ""), raw: m[0] });
      // Emit the implied close so void elements do not desynchronise the stream.
      if (VOID.has(name)) out.push({ kind: "close", name });
    }
  }
  if (last < html.length) out.push({ kind: "text", text: html.slice(last) });
  return out;
}

/* ------------------------------------------------------------------------ */
/* Normalisation levels                                                      */
/* ------------------------------------------------------------------------ */

export type Level = 0 | 1 | 2 | 3;

/**
 * Attributes dropped at L3, with the reason each one is bookkeeping rather
 * than content. Nothing goes in this list that the frontend reads — every
 * entry was checked against `next-app/lib/processCooked.ts`, `PostHtml.tsx`
 * and the `next-app/lib/api` modules first.
 *
 * All but the last are Discourse's. `data-user-id` is ours, and belongs here
 * for the same reason: it carries no content, it exists so a display name can
 * be resolved from an id instead of re-parsing a username out of an href, and
 * no rendering depends on it.
 */
export const L3_IGNORED_ATTRS = new Map<string, string>([
  ["data-user-id", "our mention's user id; identity, not content"],
  // Upload bookkeeping. Discourse re-resolves an upload's CDN URL on rebake
  // from these; we hold the same facts as `post_attachments` + `uploads` rows.
  ["data-base62-sha1", "upload identity, re-derivable from the attachment row"],
  ["data-orig-src", "pre-CDN upload URL, rebake input only"],
  ["data-download-href", "download URL, re-derivable from the upload row"],
  ["data-dominant-color", "placeholder colour, an uploads column in our model"],
  ["data-thumbnail", "thumbnail hint, an uploads column in our model"],
  // Image geometry: Discourse copies width/height off the upload record.
  ["width", "image geometry, an uploads column in our model"],
  ["height", "image geometry, an uploads column in our model"],
  ["srcset", "responsive variants generated from the upload record"],
  ["sizes", "responsive variants generated from the upload record"],
  ["loading", "lazy-loading hint, a frontend rendering decision"],
  // Heading anchors: Discourse's own in-page TOC links. No call site reads them.
  ["id", "heading anchor id, unread by the frontend"],
  ["name", "heading anchor name, unread by the frontend"],
]);

/** Class tokens that only exist for Discourse's own client-side JS. */
export const L3_IGNORED_CLASSES = new Set(["anchor"]);

/**
 * Class tokens that name the same thing under two spellings.
 *
 * `inline-onebox-loading` is Discourse's crawl-pending state — "a background
 * job will replace this anchor with a resolved card". We emit `inline-onebox`
 * because no such job exists here. The frontend cannot tell them apart:
 * `extractOneboxes` matches `class="…onebox…"` and nothing in `next-app`
 * styles either spelling. Folding them at L3 is the same move as dropping
 * `data-base62-sha1` — it removes Discourse bookkeeping, not content.
 *
 * The residual reported for the `onebox` cause AFTER this fold is therefore
 * the real gap: links Discourse marked for a preview card and we did not.
 */
const L3_CLASS_ALIASES = new Map<string, string>([
  ["inline-onebox-loading", "inline-onebox"],
]);

/**
 * Whole elements dropped at L3, matched on the opening tag before any
 * attribute filtering. Only Discourse's heading permalink qualifies: it is an
 * empty `<a class="anchor" name="…" href="#…">` the Ember app injects in front
 * of every heading for its in-page table of contents. Nothing in `next-app`
 * selects it — checked against `processCooked.ts`, `PostHtml.tsx` and the
 * `lib/api` modules — and it has no content, so dropping it removes markup
 * with no counterpart rather than hiding a real difference.
 */
const L3_DROPPED_ELEMENTS: Array<{ name: string; test: RegExp }> = [
  { name: "a", test: /class="[^"]*\banchor\b[^"]*"/ },
];

function normaliseAttrs(attrs: Array<[string, string]>, level: Level): Array<[string, string]> {
  let out = attrs;
  if (level >= 3) {
    out = out.filter(([k]) => !L3_IGNORED_ATTRS.has(k));
    out = out.map(([k, v]) =>
      k === "class"
        ? [
            k,
            v
              .split(/\s+/)
              .filter((c) => c && !L3_IGNORED_CLASSES.has(c))
              .map((c) => L3_CLASS_ALIASES.get(c) ?? c)
              .join(" "),
          ]
        : [k, v],
    );
    out = out.filter(([k, v]) => !(k === "class" && v === ""));
  }
  if (level >= 2) {
    out = out.map(([k, v]) =>
      k === "class" ? [k, v.split(/\s+/).filter(Boolean).sort().join(" ")] : [k, v],
    );
    out = [...out].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  }
  return out;
}

/** One token rendered as the comparable string for `level`. */
function key(token: Token, level: Level): string {
  switch (token.kind) {
    case "text":
      return `#${token.text}`;
    case "comment":
      return `!${token.text}`;
    case "close":
      return `</${token.name}`;
    case "open": {
      if (level === 0) return `<${token.raw}`;
      const attrs = normaliseAttrs(token.attrs, level)
        .map(([k, v]) => `${k}=${v}`)
        .join(" ");
      return `<${token.name} ${attrs}`;
    }
  }
}

/**
 * The comparable token stream for a document at `level`.
 *
 * L0 is the raw string, so it never reaches here. L1+ folds runs of whitespace
 * to one space and drops whitespace-only text between tags — everywhere except
 * inside `<pre>`/`<code>`, where whitespace is the content.
 */
export function stream(html: string, level: Level): string[] {
  if (level === 0) return [html];
  const tokens = tokenise(html);
  const out: string[] = [];
  let verbatimDepth = 0;
  let dropping: string | null = null;
  let dropDepth = 0;
  for (const token of tokens) {
    if (level >= 3) {
      if (dropping) {
        if (token.kind === "open" && token.name === dropping) dropDepth++;
        if (token.kind === "close" && token.name === dropping) {
          dropDepth--;
          if (dropDepth === 0) dropping = null;
        }
        continue;
      }
      if (token.kind === "open") {
        const rule = L3_DROPPED_ELEMENTS.find(
          (r) => r.name === token.name && r.test.test(token.raw),
        );
        if (rule) {
          dropping = token.name;
          dropDepth = 1;
          continue;
        }
      }
    }
    if (token.kind === "open" && PRESERVE_WHITESPACE.has(token.name)) verbatimDepth++;
    if (token.kind === "close" && PRESERVE_WHITESPACE.has(token.name) && verbatimDepth > 0) {
      verbatimDepth--;
    }
    if (token.kind === "text" && verbatimDepth === 0) {
      const folded = token.text.replace(/\s+/g, " ");
      if (folded.trim() === "") continue;
      out.push(`#${folded.trim()}`);
      continue;
    }
    out.push(key(token, level));
  }
  return out;
}

/** Cheap equality at `level`; avoids building a diff when there is none. */
export function equalAt(a: string, b: string, level: Level): boolean {
  if (level === 0) return a.trim() === b.trim();
  const sa = stream(a, level);
  const sb = stream(b, level);
  if (sa.length !== sb.length) return false;
  for (let i = 0; i < sa.length; i++) if (sa[i] !== sb[i]) return false;
  return true;
}
