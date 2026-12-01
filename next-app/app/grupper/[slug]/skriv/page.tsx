"use client";

import { useStepBack } from "@/components/BackLink";
import { use } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PostComposer } from "@/components/PostComposer";
import { useV1Group } from "@/lib/hooks/useGroupPage";
import { useTitle } from "@/lib/hooks/useTitle";
import { reportComposerDirty, reportPosted } from "@/lib/nativeBridge";
import { useChannelMode } from "@/experiments/channels/mode";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/groups";
import { VerificationWall } from "@/components/VerificationSheet";
import { useVerificationGate } from "@/lib/hooks/useVerification";

/**
 * THE POST COMPOSER AS A PAGE (native-feed spec §3.4) — and nothing else: the
 * layouts above leave out their chrome for this path (`isComposerRoute`).
 *
 * The app's full-screen composer frame opens it as `?ramme=1`, draws its own
 * title and ✕, and learns over the bridge (`composer` capability) whether there
 * is a draft to guard and when the post exists — then it closes itself, so the
 * page does not navigate. BOTH are needed: the capability says the app CAN host
 * the frame, `ramme=1` says this page IS in it. Reached any other way — a
 * browser, or a plain link inside the app — it is an ordinary page with its
 * own exits that goes to the new post.
 *
 * `?del=/opslag/123` is "Del i en gruppe" (OSO-929): that post's link goes in
 * the box. `PostComposer` takes nothing but that exact shape, so a crafted URL
 * cannot put words of its own in somebody's composer.
 *
 * The group is already in the cache: `GroupLayoutClient` does not render this
 * page until it has it.
 */
export default function WritePostPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ ramme?: string | string[]; del?: string | string[] }>;
}) {
  const { slug } = use(params);
  const query = use(searchParams);
  const framed = query.ramme === "1";
  const shared = typeof query.del === "string" ? query.del : undefined;
  const router = useRouter();
  const { data: group } = useV1Group(slug);
  const channelMode = useChannelMode();
  const t = useT(m);
  const stepBack = useStepBack();
  const { readOnly } = useVerificationGate();
  useTitle(t.writePostTitle);

  if (!group) return null;

  // OSO-1577: read-only until verified. Said in the composer's place, with the
  // way back; in the app's frame the native ✕ is that way.
  if (readOnly) {
    return (
      <VerificationWall>
        <p className={framed ? "native-composer:hidden" : undefined}>
          <Link onClick={stepBack} href={`/grupper/${slug}`} className="text-sm font-medium text-primary hover:underline">
            {t.backToGroup}
          </Link>
        </p>
      </VerificationWall>
    );
  }

  if (!group.can.createPost) {
    return (
      <div className="p-8 text-center">
        <p className="text-sm text-muted-foreground">{t.onlyMembersCanPost}</p>
        <Link
          onClick={stepBack}
          href={`/grupper/${slug}`}
          className={`${framed ? "native-composer:hidden " : ""}inline-block mt-3 text-sm font-medium text-primary hover:underline`}
        >
          {t.backToGroup}
        </Link>
      </div>
    );
  }

  return (
    <PostComposer
      page
      framed={framed}
      groupId={group.id}
      groupSlug={slug}
      allowAnonymous={group.allowAnonymousPosts}
      prefillPath={shared}
      onDirtyChange={framed ? reportComposerDirty : undefined}
      onPosted={(post) => {
        if (framed && reportPosted(post.id, slug)) return;
        // Channel mode (OSO-855): a member lands in the channel with the new post
        // at the bottom, not in the post's own thread (where the post page sends them).
        const inChannel = channelMode && group.viewerMembership?.status === "active";
        router.push(inChannel ? `/gruppe-kanal/${slug}` : `/grupper/${slug}/opslag/${post.id}`);
      }}
      onClose={() => router.push(`/grupper/${slug}`)}
    />
  );
}
