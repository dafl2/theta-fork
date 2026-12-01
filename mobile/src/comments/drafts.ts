import { readStored, writeStored } from "../cache";
import type { Mention } from "./mentions";
import { draftWithLink } from "../../../next-app/lib/shareMessage";

/**
 * A comment draft per post, kept on the device (the web's `useDraft`,
 * `comment:{postId}`): the text and who is mentioned in it — and the post
 * composer's per group, under `post:{slug}` (the web's key), with its title;
 * a message's per conversation and one for "Ny besked" (`message:{id}`,
 * `message:new`, src/dm/Composer.tsx). Pictures are not kept — an upload
 * belongs to the session that made it.
 * Cleared on logout with the rest (src/cache.ts `forgetEverything`).
 */
/** `labels`: a rich-text box's draft (src/compose/RichField.tsx), whose text is the stored markdown and these the names behind its tokens. */
export type CommentDraft = { text: string; mentions: Mention[]; title?: string; labels?: Mention[]; at: number };

const NAME = "drafts";
/** The newest this many comment drafts; a draft on a post from last month is not worth a byte. */
const KEEP = 30;

let drafts: Record<string, CommentDraft> | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;

const all = () => (drafts ??= readStored<Record<string, CommentDraft>>(NAME) ?? {});

export function getDraft(key: number | string): CommentDraft | null {
  return all()[key] ?? null;
}

/** Empty text (and title) forgets the draft. Written to disk a moment after the typing stops. */
export function setDraft(key: number | string, text: string, mentions: Mention[], title?: string, labels?: Mention[]) {
  const d = all();
  if (text.trim() || title?.trim()) d[key] = { text, mentions, ...(title ? { title } : {}), ...(labels ? { labels } : {}), at: Date.now() };
  else delete d[key];
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    // A post draft (`post:{slug}`, one per group) was kept on purpose ("Gem
    // som kladde"), and so is a new event's (`event:new…`, its form as JSON,
    // src/events/EventForm.tsx): only comment drafts are pruned.
    const entries = Object.entries(all()).sort(([, a], [, b]) => b.at - a.at);
    const isPost = ([k]: [string, unknown]) => k.startsWith("post:") || k.startsWith("event:");
    drafts = Object.fromEntries([...entries.filter(isPost), ...entries.filter((e) => !isPost(e)).slice(0, KEEP)]);
    writeStored(NAME, drafts);
  }, 500);
}

/**
 * `text` — a shared post's link — put in the draft at `key`: after anything
 * already written there, never over it, and not twice. It is then the
 * writer's draft like anything they typed.
 */
export function addToDraft(key: string, text: string) {
  const saved = getDraft(key);
  const next = draftWithLink(saved?.text ?? "", text);
  if (next !== null) setDraft(key, next, saved?.mentions ?? [], saved?.title, saved?.labels);
}

/** After logout: the next user starts with none (the file is gone already). */
export function forgetDrafts() {
  if (timer) clearTimeout(timer);
  timer = null;
  drafts = {};
}
