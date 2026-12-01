import { afterAll, afterEach, beforeAll, expect, it } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { meKey, useMe } from "../useConversations";
import { useVerificationGate } from "../useVerification";
import { setVerificationRule, verificationRule } from "../../verificationSheet";

/**
 * OSO-1577: the gate follows `/me`. Every write surface reads the rule about
 * mandatory verification from one place, and `/me`'s poll is what fills it:
 * the date passing, and the person becoming verified, arrive without a reload.
 */
const server = setupServer();
const meta = { requestId: "req_test" };
beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => {
  server.resetHandlers();
  setVerificationRule(undefined);
});
afterAll(() => server.close());

const RULE = { isVerified: false, method: null, requiredFrom: "2027-01-15", enforced: false };

it("is read-only once /me says the date has passed, and free again once /me says verified", async () => {
  let verification: unknown = RULE;
  let reads = 0;
  server.use(
    http.get("*/api/v1/me", () => {
      reads += 1;
      return HttpResponse.json({ data: verification && { id: 7, verification }, meta: { ...meta, state: `st_${reads}`, pollAfterMs: 60_000 } });
    }),
  );
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  const { result } = renderHook(() => [useMe(), useVerificationGate()] as const, { wrapper });

  // Announced: the rule is known, and nothing is blocked yet.
  await waitFor(() => expect(result.current[1].verification?.requiredFrom).toBe("2027-01-15"));
  expect(result.current[1].readOnly).toBe(false);

  // Midnight passes on the server; the next poll says so.
  verification = { ...RULE, enforced: true };
  await act(() => queryClient.refetchQueries({ queryKey: meKey }));
  await waitFor(() => expect(result.current[1].readOnly).toBe(true));

  // They verify.
  verification = { ...RULE, enforced: true, isVerified: true, method: "mitid" };
  await act(() => queryClient.refetchQueries({ queryKey: meKey }));
  await waitFor(() => expect(result.current[1].readOnly).toBe(false));

  // Signed out: nothing is known, and nothing is read-only.
  verification = null;
  await act(() => queryClient.refetchQueries({ queryKey: meKey }));
  await waitFor(() => expect(verificationRule()).toBeUndefined());
});

it("keeps one object for one rule, so a poll that changes nothing re-renders no gate", () => {
  setVerificationRule({ ...RULE });
  const first = verificationRule();
  setVerificationRule({ ...RULE });
  expect(verificationRule()).toBe(first);
  setVerificationRule({ ...RULE, enforced: true });
  expect(verificationRule()).not.toBe(first);
});
