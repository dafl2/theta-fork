"use client";

import { useStepBack } from "@/components/BackLink";
import { use, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { isThetaError, ThetaError } from "@theta/api-client";
import { PostEditor } from "@/components/PostEditor";
import { postKey } from "@/lib/hooks/useFeedItem";
import { isRefusal, retryUnlessRefused } from "@/lib/hooks/queryRetry";
import { getPost } from "@/lib/api/posts";
import { groupPostsKey } from "@/lib/hooks/useGroupPage";
import { homeFeedKey } from "@/lib/hooks/useHomeFeed";
import { useTitle } from "@/lib/hooks/useTitle";
import { useSignedIn } from "@/lib/hooks/useSignedIn";
import { parsePostId } from "@/lib/postHref";
import { loginHref } from "@/lib/loginHref";
import { nativeBridge, reportComposerDirty, reportPosted, useInNativeShell } from "@/lib/nativeBridge";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/groups";

/**
 * THE POST EDITOR AS A PAGE (native-feed spec §3.4), the twin of `../../../skriv`:
 * the same bare frame, the same `?ramme=1` rule, the same two bridge messages —
 * `posted` after a save.
 *
 * ONE FRESH READ, as `useContentModeration.startEdit` makes for the modal: an
 * edit is seeded from what the server holds now, not from a cached copy, and
 * nothing polls behind a form that is only read once. Its own key, never
 * kept, so the post page's polled entry neither seeds nor shares it. A FAILED
 * read is still re-tried on focus and reconnect (react-query's own recovery
 * for an errored query), and by "Prøv igen" when the failure was not a refusal.
 */
export default function EditPostPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; id: string }>;
  searchParams: Promise<{ ramme?: string | string[] }>;
}) {
  const { slug, id } = use(params);
  const framed = use(searchParams).ramme === "1";
  const postId = parsePostId(id);
  const router = useRouter();
  const queryClient = useQueryClient();
  const { data: post, error, refetch, isFetching } = useQuery({
    queryKey: ["post-edit", postId],
    queryFn: async () => {
      const answer = await getPost(postId!);
      // `unchanged` is unreachable (no `ifChanged` sent); no document is
      // "findes ikke" — a refusal, so it is not retried either.
      const post = answer.unchanged ? null : answer.data;
      if (!post) throw new ThetaError({ code: "notFound", message: "Opslaget findes ikke.", status: 404 });
      return post;
    },
    enabled: postId !== null,
    gcTime: 0,
    staleTime: Infinity,
    retry: retryUnlessRefused,
  });
  const t = useT(m);
  const stepBack = useStepBack();
  useTitle(t.editPostTitle);
  const inApp = useInNativeShell();
  /**
   * SIGNED OUT IS READ OFF `/me`, NOT A 401. `GET /posts/{id}` is viewer-scoped,
   * so an expired session reads the post as anybody would — a 200 with
   * `can.edit: false` in a public group, a 404 in a private one — and never
   * answers 401. Where the edit is refused and nobody is signed in, the way
   * forward is a login, not "du kan ikke".
   */
  const signedOut = useSignedIn() === false || isThetaError(error, "unauthenticated");

  const message = (text: string, retry = false, action?: ReactNode) => (
    <div className="p-8 text-center">
      <p className="text-sm text-muted-foreground">{text}</p>
      {action}
      {retry && (
        <button
          type="button"
          onClick={() => refetch()}
          disabled={isFetching}
          className="block mx-auto mt-3 text-sm font-medium text-primary underline disabled:opacity-50"
        >
          {t.tryAgain}
        </button>
      )}
      <Link
        onClick={stepBack}
        href={`/grupper/${slug}`}
        className={`${framed ? "native-composer:hidden " : ""}inline-block mt-3 text-sm font-medium text-primary hover:underline`}
      >
        {t.backToGroup}
      </Link>
    </div>
  );

  // THE APP OWNS THE SESSION. A web login inside any of its WebViews would be
  // a second one, so there the way back is the shell's own sign-out → its
  // login screen (`{type:"logout"}`, which every app build handles).
  const signIn = () =>
    message(
      t.signedOut,
      false,
      inApp ? (
        <button
          type="button"
          onClick={() => nativeBridge()?.postMessage(JSON.stringify({ type: "logout" }))}
          className="block mx-auto mt-3 text-sm font-medium text-primary underline"
        >
          {t.signInAgain}
        </button>
      ) : (
        <Link
          href={loginHref(`/grupper/${slug}/opslag/${id}/rediger`)}
          className="block mt-3 text-sm font-medium text-primary hover:underline"
        >
          {t.signIn}
        </Link>
      ),
    );

  if (!post) {
    if (signedOut && (isThetaError(error, "notFound") || isThetaError(error, "unauthenticated"))) {
      return signIn();
    }
    if (postId === null || isThetaError(error, "notFound")) {
      return message(t.postNotFound);
    }
    // A refusal (403 …) answers the same on a retry; a failure is worth
    // "Prøv igen", and so is a rate limit, which passes — it is only never
    // retried automatically.
    const retry = !isRefusal(error) || isThetaError(error, "rateLimited");
    return error ? message(t.postLoadFailed, retry) : null;
  }
  if (!post.can.edit) return signedOut ? signIn() : message(t.cannotEditPost);

  const postHref = `/grupper/${post.group.slug}/opslag/${post.id}`;

  return (
    <PostEditor
      page
      framed={framed}
      postId={post.id}
      initialText={post.bodyMarkdown ?? ""}
      initialBodyHtml={post.bodyHtml}
      initialAttachments={post.attachments}
      hidden={post.isHidden}
      groupId={post.group.id}
      groupSlug={post.group.slug}
      onDirtyChange={framed ? reportComposerDirty : undefined}
      onSaved={() => {
        queryClient.invalidateQueries({ queryKey: groupPostsKey(post.group.slug) });
        queryClient.invalidateQueries({ queryKey: homeFeedKey });
        queryClient.invalidateQueries({ queryKey: postKey(post.id) });
        if (!(framed && reportPosted(post.id, post.group.slug))) router.push(postHref);
      }}
      onClose={() => router.push(postHref)}
    />
  );
}
