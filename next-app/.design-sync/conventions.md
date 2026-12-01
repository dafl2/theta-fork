# Theta Design System — conventions

A compact, soft-rounded, **dark-mode-first** React + Tailwind v4 system.
Palette: gray neutrals + **indigo** brand. Components are presentation-only
(no data fetching, no context) — import and compose them directly.

## Setup
- **No provider needed.** Components render standalone.
- **Dark mode** is class-based: put `class="dark"` on an ancestor (e.g.
  `<html class="dark">`). Every semantic token flips automatically — never
  write `dark:` color variants yourself.
- **Fonts:** `Neureal` for display/headings (`font-display`), `Inter` for body.

## Styling idiom — use the semantic token utilities, NOT raw `gray-*`/`indigo-*`
The whole point of this system is that color comes from named roles that
theme themselves. Build layout glue with these utilities:

| Role | Utilities |
|---|---|
| Surfaces | `bg-background` (page), `bg-surface` (cards), `bg-surface-2` (raised), `bg-muted` (subtle fill/hover) |
| Borders | `border-border`, `border-border-strong` |
| Text | `text-foreground`, `text-muted-foreground`, `text-subtle-foreground` |
| Brand | `bg-primary`, `bg-primary-hover`, `text-primary-foreground`, `bg-primary-muted`, `text-primary-muted-foreground` |
| Destructive | `bg-destructive`, `text-destructive-foreground`, `bg-destructive-muted`, `text-destructive-muted-foreground` |
| Success | `bg-success`, `bg-success-muted`, `text-success-muted-foreground` |
| Warning | `bg-warning`, `bg-warning-muted`, `text-warning-muted-foreground` |
| Focus ring | `ring-ring` |
| Radii | `rounded-control` (buttons/inputs), `rounded-card` (cards) |

Type is compact: `text-sm`/`text-xs` dominate; `font-medium` is the workhorse
emphasis. Spacing uses the standard 4px scale (`gap-2`, `gap-3`, `p-4`, `p-5`).

Writing `bg-gray-900` or `text-indigo-600` directly breaks theming — always
reach for the token utility instead.

## Where the truth lives
- `styles.css` — imports the tokens and `_ds_bundle.css`; read it to see every
  available token utility.
- Per component: `<Name>.d.ts` (props API) and `<Name>.prompt.md` (usage).

## Idiomatic build snippet
```tsx
import { Card, CardHeader, CardTitle, CardContent, CardFooter, Button, Badge } from "<pkg>";

<Card className="w-80">
  <CardHeader>
    <div className="flex items-center justify-between">
      <CardTitle>Klimagruppen</CardTitle>
      <Badge tone="success">Offentlig</Badge>
    </div>
  </CardHeader>
  <CardContent className="text-sm text-muted-foreground">
    342 medlemmer · 18 begivenheder
  </CardContent>
  <CardFooter>
    <Button size="sm" fullWidth>Tilmeld</Button>
    <Button size="sm" variant="secondary" fullWidth>Del</Button>
  </CardFooter>
</Card>
```

Primitives: `Button` (variant: primary/secondary/outline/ghost/destructive;
size: sm/md/lg), `Card` (+ `CardHeader`/`CardTitle`/`CardDescription`/
`CardContent`/`CardFooter`), `Badge` (tone + soft/solid), `Avatar`, `Input`,
`Textarea`, `Select`, `Tabs`, `Dialog` (+ `DialogHeader`/`DialogTitle`/
`DialogDescription`/`DialogBody`/`DialogFooter`), `Tooltip`, `Skeleton`,
`Spinner`.
