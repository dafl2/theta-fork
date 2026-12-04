# AGENTS.md

The conventions for changing this code, for people and coding agents alike, are
in [CONVENTIONS.md](CONVENTIONS.md). Read it before making a change.

## Accessibility rules CI enforces

`Accessibility AA` blocks merging: every WCAG 2.1 level A and AA criterion,
checked by machine where one can (colour contrast, jsx-a11y lint, source
scans, axe on rendered parts) and by the checklist in the PR description where none can. Tick each
line once you have checked it, or tick only "This PR changes nothing anyone
sees or hears". `Theta accessibility rules` shows red but does not block: 7:1
text everywhere, every tappable thing outlined in Windows high contrast and Høj
kontrast, a chosen state not shown by fill alone, photos marked for Smart
Invert, colour tokens instead of raw colours. Run
`node scripts/a11y/check.mjs aa` and `node scripts/a11y/check.mjs house` before
you push. Each failure says what broke, where and how to fix it; the details,
and how to update a ratchet, are in
[CONVENTIONS.md](CONVENTIONS.md#accessibility-rules-ci-enforces).
