# design-sync notes — Theta Design System

This repo is a **Next.js app**, not a published component library. The design
system was authored *into* the app during the first sync:
- Semantic tokens live in `app/globals.css` (`@theme inline` + `:root`/`.dark`).
- Primitives live in `components/ui/` (token-based, presentation-only).

## Build mechanics (package shape, synth-entry)
- There is **no `dist/`**. The converter runs in synth-entry mode: it derives
  components from PascalCase exports in `components/ui/*.tsx`.
- `--entry ./dist/index.js` is passed **deliberately at a non-existent path**.
  It exists only to make `PKG_DIR` walk up to the repo root (so `srcDir` and
  `cssEntry` resolve); the converter then logs `[NO_DIST]` and synthesizes the
  entry from `components/ui`. The `[NO_DIST]` line is expected, not an error.
- `node .ds-sync/package-build.mjs --config .design-sync/config.json \
    --node-modules ./node_modules --entry ./dist/index.js --out ./ds-bundle`

## CSS (Tailwind v4)
- Styling is Tailwind utilities, which the converter does NOT compile. Before
  every build, regenerate the static stylesheet that `cssEntry` points at:
  `npx @tailwindcss/cli -i app/globals.css -o .design-sync/.cache/ds-compiled.css`
  (auto-scans the repo, so `components/ui` + `.design-sync/previews` classes are
  all included; rerun it after authoring/editing previews).
- `.design-sync/.cache/` is gitignored, so the compiled CSS is regenerated each
  run — it is a build input, not a committed artifact.

## Fonts
- Neureal (display/headings) ships from `public/fonts/neureal-regular.woff2` via
  `cfg.extraFonts`. The file is not in the repo (licence): run
  `scripts/fetch-private-fonts.sh` with `THETA_FONTS_TOKEN` set first.
- Inter (body, via `--font-inter` from next/font/local, file in `app/fonts/`) has no static `@font-face` — it
  is a runtime font, suppressed via `cfg.runtimeFontPrefixes`.

## Component scope
- Compound sub-parts (`CardHeader`, `DialogTitle`, …) are pruned from the card
  list via `componentSrcMap: null` — they still ship in the bundle (importable),
  they just don't get their own preview cards. They're exercised inside their
  parent's preview (Card, Dialog).

## Token safelist
- `app/globals.css` ends with `@source inline(...)` lines that safelist the full
  semantic token-utility set. WHY: Tailwind only emits utilities it sees used;
  unused ones (e.g. `bg-background`, `border-border-strong`) would otherwise be
  absent from the shipped CSS, and the claude.ai/design agent's rendered designs
  consume ONLY the static stylesheet. The safelist guarantees every token
  utility is always available. If you add a new semantic token, add its
  utilities to the safelist too.

## Preview gotchas (carried in `.design-sync/previews/`)
- **Tooltip** bubble is hover-only. `Revealed` forces it visible with a wrapper
  arbitrary-variant `[&_[role=tooltip]]:opacity-100` (higher specificity than the
  component's `opacity-0`). Not a reimplementation — just a static-preview reveal.
- **Dialog** is a `fixed inset-0` overlay; centered on the full page it clipped
  above the capture crop. `Confirm` bounds it in a sized relative box and flips
  the overlay `fixed`→`absolute` via `[&>div]:!absolute`. Override is
  `cardMode: single, viewport: 500x340`.
- Both tricks rely on arbitrary utilities being scanned — that's why the CSS is
  regenerated (scanning `.design-sync/previews`) before each build.

## Re-sync risks (watch-list for the next run)
- **CSS must be regenerated before every build** (the Tailwind step in "CSS"
  above) AND re-run the font-url `sed`. The driver/converter does NOT compile
  Tailwind; it only copies `cssEntry`. Skipping this ships a stale stylesheet
  (missing any utilities added since).
- **`--entry ./dist/index.js` is intentionally a dead path.** If someone later
  adds a real `dist/` build, the converter would bundle THAT instead of synthing
  from `components/ui` — re-point `--entry` or remove it deliberately.
- **Component list = PascalCase exports in `components/ui/*.tsx`.** Adding a new
  primitive auto-includes it; adding a PascalCase non-component export (a variant
  map, a context) would over-include — prune via `componentSrcMap: {Name: null}`.
- Grades live in gitignored `.design-sync/.cache/` — durable verified-state is the
  uploaded `_ds_sync.json`. A fresh clone re-verifies from scratch (expected).

## Known render warns
- (none — render check was fully clean, 12/12)
