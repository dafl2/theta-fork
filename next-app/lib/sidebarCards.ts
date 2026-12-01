/**
 * A GROUP'S CARDS UNDER "OM", WRITTEN BACK WHOLE (OSO-594, OSO-1510).
 *
 * `PATCH /groups/{ref}` replaces the whole list, so every editor sends back
 * the cards it does not edit as they are. A list card (`subgroups`, `groups`)
 * goes back with its `kind` and `groupIds`, never as its rendering: sent as
 * `{title, body}` it would come back a text card (or be refused, its body
 * being empty). Shared by the web's two editors and the app's.
 */
type Kind = "text" | "subgroups" | "groups";
type ReadCard<Id> = { kind?: Kind; title: string; body: string; groupIds?: Id[] };
export type CardWrite<Id> =
  | { title: string; body: string }
  | { kind: "subgroups"; title: string }
  | { kind: "groups"; title: string; groupIds: Id[] };

/** A card without `kind` (a copy cached before OSO-1510) is a text card. */
export const isTextCard = (card: { kind?: Kind }) => (card.kind ?? "text") === "text";

/** A card as read, as a save sends it back: the markdown or the list's own fields. */
export function cardToWrite<Id>(card: ReadCard<Id>): CardWrite<Id> {
  if (card.kind === "subgroups") return { kind: "subgroups", title: card.title };
  if (card.kind === "groups") return { kind: "groups", title: card.title, groupIds: card.groupIds ?? [] };
  return { title: card.title, body: card.body };
}

/**
 * An editor that only edits the TEXT cards (Gruppeindstillinger, the app):
 * its texts back in the text cards' places, each list card where it was, and
 * any text card added after the rest.
 */
export function withListCards<Id>(saved: readonly ReadCard<Id>[], texts: readonly CardWrite<Id>[]): CardWrite<Id>[] {
  const rest = [...texts];
  const out = saved.flatMap((card) => (isTextCard(card) ? rest.splice(0, 1) : [cardToWrite(card)]));
  return [...out, ...rest];
}
