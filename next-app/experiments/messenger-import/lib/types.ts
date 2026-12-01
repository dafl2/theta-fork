/**
 * THE NEUTRAL FORMAT both export parsers emit, and the wire contract with the
 * backend's import endpoint — rename nothing here without changing it there.
 *
 * Facebook's two export formats disagree on nearly every key, so they meet
 * here once and nothing downstream knows which one a chat came from beyond
 * `source`.
 */

export type MediaKind = "image" | "video" | "audio" | "file";

/** `path` is the full zip entry path — the same string as `ZipEntry.path`. */
export interface ImportMedia {
  path: string;
  kind: MediaKind;
}

export interface ImportReaction {
  actor: string;
  emoji: string;
}

export interface ImportMessage {
  sender: string;
  /** Milliseconds since the epoch. */
  sentAt: number;
  text: string | null;
  media: ImportMedia[];
  reactions: ImportReaction[];
}

export interface ImportThread {
  source: "facebook";
  /** Stable across sessions so an interrupted upload can resume. */
  key: string;
  title: string;
  participants: string[];
  /** Ascending by `sentAt`, stable. */
  messages: ImportMessage[];
}

/**
 * One pickable thread, found from the archive listing. For the classic
 * format `title`/`participants` are not known until `loadThreadHeader`
 * parses its first JSON file: `title` is then a placeholder derived from the
 * folder name and `participants` is empty.
 */
export interface ThreadSummary {
  source: ImportThread["source"];
  key: string;
  title: string;
  participants: string[];
  /** In merge order: message_1.json first. */
  jsonPaths: string[];
  mediaDir?: string;
}
