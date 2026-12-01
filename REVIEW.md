# Review guidance

What a review of a Theta PR checks beyond "is it correct". Claude Code Review
reads this file from the repository root; a local `/code-review` may not, so
AGENTS.md (*Making a change*) asks for the diff to be held against it either way.

## Accessibility — every diff that touches UI, web or native

Hold the diff to the rules in
[AGENTS.md → Accessibility](AGENTS.md#accessibility) — the list lives there,
once, with the reason behind each rule. A change that breaks one is a
finding, not a nit: name the rule and the line.
