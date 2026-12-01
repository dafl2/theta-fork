/**
 * "Anna", "Anna og Bo", "Anna, Bo og Cecilie" — a list as a sentence says it,
 * with the language's own "og" / "and" / "aamma" before the last. No serial
 * comma: neither Danish nor the app's British English writes one. Shared with
 * the app (`mobile/src/i18n/messages/dm.ts`), as `shareMessage` is.
 */
export function joinList(items: readonly string[], and: string): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} ${and} ${items[items.length - 1]}`;
}
