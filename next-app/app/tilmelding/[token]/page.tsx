import { EventSignupConfirm } from "./EventSignupConfirm";

/**
 * WHERE AN EVENT SIGN-UP MAIL LANDS (OSO-785), for a new account and an
 * existing one alike. Not under a prefix the app claims: a signed-in app drops
 * a login link unredeemed, and a new account is one the app has never seen.
 * `?begivenhed=` is the public event's id, so the page can say which event
 * without looking the token up.
 */
export default async function EventSignupConfirmPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ begivenhed?: string | string[] }>;
}) {
  const [{ token }, { begivenhed }] = await Promise.all([params, searchParams]);
  const eventId = typeof begivenhed === "string" && /^\d+$/.test(begivenhed) ? Number(begivenhed) : null;
  return <EventSignupConfirm token={token} eventId={eventId} />;
}
