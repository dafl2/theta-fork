import { useLocalSearchParams } from "expo-router";

import { PostComposer } from "../src/compose/PostComposer";

/**
 * The post composer, a modal over everything (app/_layout.tsx); opened by
 * `openComposer`. Its drawer ("Kassér opslag?") is the app's one, which the
 * iPhone draws above this modal too (ui/Sheet.tsx).
 */
export default function Skriv() {
  const { slug, postId, share } = useLocalSearchParams<{ slug: string; postId?: string; share?: string }>();
  return <PostComposer slug={slug} postId={postId ? Number(postId) : undefined} share={share} />;
}
