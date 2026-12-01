import { redirect } from "next/navigation";

/**
 * A LOGIN LINK FROM BEFORE OSO-1056, still in old mails. Login links are
 * retired (2026-12-01): it goes to the page that says so.
 */
export default async function OlderLoginLinkPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  redirect(`/adgang/${encodeURIComponent(token)}`);
}
