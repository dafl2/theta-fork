import DecisionClient from "./DecisionClient";

/**
 * `/afgoerelser/{notificationId}` — where a moderation decision explains
 * itself (OSO-666). No `generateMetadata`: the page is one person's own
 * decision and is never shared, so there is nothing here for an unfurler to
 * read, and reading the notification server-side to build a title would put
 * the removed content in a preview card.
 */
export default async function DecisionPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <DecisionClient id={id} />;
}
