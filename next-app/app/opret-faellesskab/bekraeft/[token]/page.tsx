import { GroupCreationConfirm } from "./GroupCreationConfirm";

/**
 * WHERE THE LAUNCH PAGE'S CONFIRM MAIL LANDS (OSO-1500), for a new account
 * and an existing one alike. Not under a prefix the app claims, so it opens
 * in the browser that will hold the new session.
 */
export default async function GroupCreationConfirmPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <GroupCreationConfirm token={token} />;
}
