/**
 * How an `@mention` looks inside rendered post, comment and event-description
 * HTML: the violet pill. It is a class string handed to `RichContent`, not a
 * rule in globals.css, because the DM bubble and the lightbox draw mentions
 * their own way. Tailwind reads this file like any other, so the arbitrary
 * variants below are generated.
 */
export const MENTION_PILL =
  "[&_.mention]:text-violet-700 dark:[&_.mention]:text-violet-300 [&_.mention]:bg-violet-50 dark:[&_.mention]:bg-violet-950 [&_.mention]:px-1 [&_.mention]:py-0.5 [&_.mention]:rounded [&_.mention]:font-medium [&_.mention]:no-underline [&_.mention:hover]:bg-violet-100 dark:[&_.mention:hover]:bg-violet-900";
