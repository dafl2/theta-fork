## What and why

<!-- What changes for the people using Theta, and why. -->

## Accessibility (WCAG 2.1 AA)

Tick every line that holds for this change (`[x]`), or tick only the first line. The "Accessibility AA" check fails until you do; editing this description re-runs it. See CONVENTIONS.md, "Accessibility rules CI enforces".

- [ ] This PR changes nothing anyone sees or hears (only server code, tests, CI or docs). This covers every line below. <!-- a11y:none -->

- [ ] Keyboard: everything I added works with Tab, Enter, Space and Escape; focus moves in a sensible order, never gets stuck, and can always be seen. <!-- a11y:keyboard -->
- [ ] Screen reader: new buttons, fields, pictures and headings have names that say what they are or do, including the words shown on them; they are read in a sensible order; new messages (errors, "Gemt", counts) are announced. <!-- a11y:screen-reader -->
- [ ] Colour and senses: nothing is told apart by colour alone, and no instruction depends only on shape, place or sound. <!-- a11y:colour -->
- [ ] Zoom and small screens: at 200% text size, on a 320px-wide screen, turned either way and with wider line and letter spacing, nothing is cut off or overlaps and nothing scrolls sideways. <!-- a11y:zoom -->
- [ ] Pop-ups on hover or focus (tooltips, previews) can be closed with Escape, can be hovered themselves, and stay until closed. <!-- a11y:hover -->
- [ ] Predictable: nothing big happens just because something gets focus or a value is picked; menus sit where they always do; the same thing has the same name as elsewhere; a new page can be reached from a menu or search. <!-- a11y:consistent -->
- [ ] Forms: an error says in words what is wrong and how to fix it; anything that deletes, pays or sends for good can be checked, confirmed or undone. <!-- a11y:forms -->
- [ ] Time and motion: no time limit, or it can be extended; anything that moves, blinks or updates by itself for over 5 seconds can be paused; nothing flashes more than 3 times a second; every swipe, drag or pinch also has a one-tap way. <!-- a11y:time-motion -->
- [ ] Text: words are real text, not pictures of text; words in another language than the page's are marked with `lang`. <!-- a11y:text -->
