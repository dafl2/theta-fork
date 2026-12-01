import { parseInviteEmails } from "@/lib/inviteEmails";

/**
 * One address, normalised, or `null` when it is not one address: the launch
 * page's creator e-mail (OSO-1500). Read by `parseInviteEmails`, so an address
 * called good here is not refused by the server.
 */
export function singleEmail(text: string): string | null {
  const parsed = parseInviteEmails(text);
  return parsed.invalid.length === 0 && parsed.valid.length === 1 ? parsed.valid[0]! : null;
}
