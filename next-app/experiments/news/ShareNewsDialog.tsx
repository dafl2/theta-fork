"use client";

import { useRouter } from "next/navigation";
import type { NewsItem } from "@theta/api-client";
import {
  Dialog,
  DialogBody,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/Dialog";
import { GroupPickList } from "@/components/GroupPickList";
import { useMyGroups } from "@/lib/hooks/useMyGroups";
import { DRAFT_PREFIX } from "@/lib/hooks/useDraft";
import { useT } from "@/lib/i18n/client";
import m from "@/experiments/news/messages";
import { Loader } from "@/components/ui/Loading";

/**
 * SHARING AN ARTICLE INTO A GROUP.
 *
 * WHAT IT CREATES IS AN ORDINARY POST, and the news system ends at this
 * dialog. Choosing a group writes the article's URL into that group's composer
 * draft and navigates to the group's write page (`/grupper/{slug}/skriv`); the reader adds whatever they wanted to say and
 * posts it themselves. From that moment nothing about it is a news item —
 * comments, reactions, moderation, search and notifications all work because
 * there is no new content type for them to have missed.
 *
 * SO THE UNFURLING IS FREE TOO. The composer already previews the first link
 * in the text, and the published post derives its card from the first anchor
 * in `body_html`. The article's headline and picture appear because the
 * existing link-preview path fetches them, not because this feature passed
 * them along — which means a shared article looks exactly like one a person
 * pasted by hand, because it IS one.
 *
 * THE DRAFT IS THE HANDOFF, and it is deliberately not a new mechanism:
 * `useDraft` already persists a per-group composer draft under
 * `theta:draft:post:{slug}` and hydrates it on mount. Writing that key is the
 * whole of the prefill.
 *
 * NOTHING IS POSTED HERE. A dialog that published on a single tap would put an
 * unedited headline into a neighbourhood group, and "why I am sharing this" is
 * the sentence that turns a link into a conversation — which is the entire
 * point of the feature.
 */
export function ShareNewsDialog({
  item,
  sourceName,
  open,
  onClose,
}: {
  item: NewsItem;
  sourceName: string;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT(m);
  const router = useRouter();
  const { data, isLoading } = useMyGroups();
  // Only groups the reader may post in (OSO-1160): the share lands in the
  // group's composer, which a members-read-only group would not let them send.
  const groups = data?.filter((g) => g.can.createPost);

  const share = (slug: string) => {
    try {
      /**
       * APPENDED, NOT OVERWRITTEN. A draft in that group may be something the
       * reader started and has not finished, and silently replacing it would
       * lose writing that nobody else has a copy of.
       */
      const key = `${DRAFT_PREFIX}post:${slug}`;
      const existing = localStorage.getItem(key) ?? "";
      const body = existing ? `${existing.replace(/\s+$/, "")}\n\n${item.url}` : `${item.url}\n\n`;
      localStorage.setItem(key, body);
    } catch {
      // No storage: the composer opens empty and the reader pastes the link
      // themselves. Worse, but not broken — so we still navigate.
    }
    onClose();
    // The composer as a page, open on arrival and reading the same
    // `post:{slug}` draft — the group page's composer is a collapsed button,
    // behind which a share looked like it had silently failed.
    router.push(`/grupper/${slug}/skriv`);
  };

  return (
    <Dialog open={open} onClose={onClose}>
      <DialogHeader>
        <DialogTitle>{t.shareInGroup}</DialogTitle>
        <p className="text-sm text-muted-foreground">
          {t.shareIntro(sourceName)}
        </p>
      </DialogHeader>
      <DialogBody>
        {isLoading && <Loader fill={false} label={t.loadingGroups} className="py-6" />}

        {!isLoading && (groups?.length ?? 0) === 0 && (
          <p className="text-sm text-muted-foreground">
            {(data?.length ?? 0) === 0 ? t.noGroups : t.noPostableGroups}
          </p>
        )}

        {groups && <GroupPickList groups={groups} onPick={(g) => share(g.slug)} />}
      </DialogBody>
    </Dialog>
  );
}
