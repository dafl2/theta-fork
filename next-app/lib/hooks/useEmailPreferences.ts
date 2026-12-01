"use client";

import { useQuery } from "@tanstack/react-query";
import {
  getEmailPreferences,
  unsubscribeAllEmails,
  updateEmailPreferences,
  type EmailPreferences,
  type UpdateEmailPreferencesInput,
} from "../api/notification-preferences";
import { useWriteThroughPrefs } from "./useNotificationPreferences";
import { retryUnlessRefused } from "./queryRetry";

export type { EmailPreferences } from "../api/notification-preferences";

const key = (token: string) => ["v1", "email-preferences", token];

/** The email switches a notification mail's signed link opens (OSO-924). */
export function useEmailPreferences(token: string) {
  return useQuery({
    queryKey: key(token),
    queryFn: () => getEmailPreferences(token),
    retry: retryUnlessRefused,
  });
}

export function useUpdateEmailPreferences(token: string) {
  return useWriteThroughPrefs(
    (input: UpdateEmailPreferencesInput) => updateEmailPreferences(token, input),
    key(token),
  );
}

export function useUnsubscribeAllEmails(token: string) {
  return useWriteThroughPrefs<void, EmailPreferences>(
    () => unsubscribeAllEmails(token),
    key(token),
  );
}
