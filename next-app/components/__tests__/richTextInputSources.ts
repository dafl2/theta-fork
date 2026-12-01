import fs from "fs";
import path from "path";
import { expect } from "vitest";

/**
 * FINDING EVERY `<RichTextInput>` IN THE TREE, for the source tests that hold
 * a property across all of them — `contentTextSize.test.tsx` (every composer
 * types at the size it posts at, OSO-629) and `richTextInputLabels.test.tsx`
 * (every composer has an accessible name, OSO-640).
 *
 * Shared rather than copied. The walk below is subtle enough to have been
 * wrong once already — see `editorTags` — and a second hand-copy is a second
 * place for that fix to be missing. It lives under `__tests__` because it is
 * test scaffolding: vitest collects only `*.test.*`, and the coverage config
 * excludes `**\/__tests__/**`, so this file is neither run nor counted.
 */

/** Every non-test .tsx file under a directory, as repo-relative paths. */
export function tsxFilesUnder(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(path.join(process.cwd(), dir), { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "__tests__") continue;
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) out.push(...tsxFilesUnder(rel));
    else if (entry.name.endsWith(".tsx") && !entry.name.includes(".test.")) out.push(rel);
  }
  return out;
}

/**
 * The files that actually render the editor — DERIVED, NOT LISTED. The first
 * version of the size test named the five files its PR touched, which is how
 * `PostCommentForm` — the highest-traffic comment box of all — shipped with
 * the very bug the test exists to catch, green the whole time. A test whose
 * scope is a list somebody typed only ever checks what that person knew.
 *
 * `RichTextInput.tsx` is not among them: it DEFINES the component and never
 * renders one (`forwardRef<RichTextInputHandle...` fails the tag lookahead).
 */
export const editorSurfaces = [...tsxFilesUnder("components"), ...tsxFilesUnder("app")].filter((file) =>
  /<RichTextInput(?=[\s/>])/.test(fs.readFileSync(path.join(process.cwd(), file), "utf-8")),
);

export function readSurface(file: string): string {
  return fs.readFileSync(path.join(process.cwd(), file), "utf-8");
}

/**
 * The assertions these serve are about CODE, and this repo's comments narrate
 * their fixes — the exempted composers explain why they are NOT
 * `text-content`, the labelled ones name the axe rule — so an unstripped scan
 * fails on its own documentation.
 */
export function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

/**
 * Every `<RichTextInput ...>` opening tag in a source file, extracted by
 * WALKING to the matching `>` rather than by regex. The previous
 * `[\s\S]*?\/>` swallowed everything up to the next self-closing element —
 * through a non-self-closing tag entirely, or only as far as a nested
 * `icon={<Send />}` — so the className it inspected was often not the
 * editor's at all. The walk tracks strings, comments and `{}` depth, so a `>`
 * only ends the tag at the top level and outside quotes (an arrow function's
 * `=>` always lives inside a `{...}` prop).
 */
export function editorTags(source: string, file: string): string[] {
  const openings = [...source.matchAll(/<RichTextInput(?=[\s/>])/g)];
  const tags: string[] = [];
  for (const m of openings) {
    let depth = 0;
    let quote: string | null = null;
    for (let i = m.index! + 1; i < source.length; i++) {
      const ch = source[i];
      if (quote) {
        if (ch === "\\") i++;
        else if (ch === quote) quote = null;
      } else if (ch === "/" && source[i + 1] === "*") {
        i = source.indexOf("*/", i + 2) + 1;
        if (i === 0) break; // unterminated comment — leave the tag unextracted
      } else if (ch === '"' || ch === "'" || ch === "`") {
        quote = ch;
      } else if (ch === "{") {
        depth++;
      } else if (ch === "}") {
        depth--;
      } else if (ch === ">" && depth === 0) {
        tags.push(stripComments(source.slice(m.index!, i + 1)));
        break;
      }
    }
  }
  // A shape the walk cannot parse must FAIL, not silently guard nothing.
  expect(tags.length, `${file}: extracted ${tags.length} of ${openings.length} <RichTextInput> tags`).toBe(
    openings.length,
  );
  return tags;
}
