import type { Metadata } from "next";
import ClaimPage from "@/experiments/messenger-import/ClaimPage";

/**
 * A Messenger name's invitation (OSO-1021, experiments/messenger-import). The
 * path segment IS a single-use credential, so it is kept out of search indexes
 * the way `/invitationer/link/[token]` is.
 */
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <ClaimPage token={token} />;
}
