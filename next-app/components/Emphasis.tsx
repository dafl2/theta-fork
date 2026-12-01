/**
 * `**fed**` -> `<strong>`, and nothing else.
 *
 * The changelog summaries are the only place in the product that carries this
 * emphasis, and they are hand-written in this repo — a markdown dependency to
 * bold three words in a file we author ourselves would be a library standing in
 * for a `split`.
 *
 * ONE COPY, BECAUSE THERE WERE TWO AND THEY HAD ALREADY DRIFTED. `/om` bolded
 * with `font-semibold`; the feed card's copy used `font-medium`, so the very
 * same summary string was rendered differently on the two pages that OSO-621
 * set out to keep in agreement. `font-semibold` is the original and stays.
 *
 * No `"use client"`: it holds no state and calls no hook, so it renders on the
 * server for `/om` and travels into the bundle for the feed's card.
 */
export function Emphasis({ text }: { text: string }) {
  return (
    <>
      {text.split("**").map((part, i) =>
        i % 2 === 1 ? (
          <strong key={i} className="font-semibold text-foreground">
            {part}
          </strong>
        ) : (
          part
        ),
      )}
    </>
  );
}
