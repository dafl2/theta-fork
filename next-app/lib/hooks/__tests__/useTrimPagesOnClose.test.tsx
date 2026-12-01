import { describe, expect, it } from "vitest";
import { renderHook } from "@testing-library/react";
import { InfiniteQueryObserver, QueryClient, QueryClientProvider, type InfiniteData } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useTrimPagesOnClose } from "../useTrimPagesOnClose";

/**
 * OSO-1448: a header dropdown shares its list's cache with /notifikationer and
 * /beskeder, which stop polling past their first page. Closed, the dropdown
 * hands the cache back as long as it found it, so the page behind keeps polling.
 */
const key = ["v1", "notifications"] as const;

function setup(pages: number) {
  const client = new QueryClient();
  const data = (n: number): InfiniteData<string, string | null> => ({
    pages: Array.from({ length: n }, (_, i) => `side ${i + 1}`),
    pageParams: Array.from({ length: n }, (_, i) => (i === 0 ? null : `c${i}`)),
  });
  client.setQueryData(key, data(pages));
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const hook = renderHook(({ open }) => useTrimPagesOnClose(open, key), {
    wrapper,
    initialProps: { open: false },
  });
  const read = () => client.getQueryData<InfiniteData<string, string | null>>(key)!;
  return { client, hook, data, read };
}

describe("useTrimPagesOnClose (OSO-1448)", () => {
  it("cuts the pages the dropdown loaded when it closes, back to the first one", () => {
    const { client, hook, data, read } = setup(1);
    hook.rerender({ open: true });
    client.setQueryData(key, data(3)); // scrolled twice in the dropdown
    hook.rerender({ open: false });
    expect(read()).toEqual(data(1));
  });

  it("also on unmount while open, as a panel that is only mounted while open", () => {
    const { client, hook, data, read } = setup(1);
    hook.rerender({ open: true });
    client.setQueryData(key, data(2));
    hook.unmount();
    expect(read()).toEqual(data(1));
  });

  it("keeps the pages the page behind had loaded before the dropdown opened", () => {
    const { client, hook, data, read } = setup(2);
    hook.rerender({ open: true });
    client.setQueryData(key, data(4));
    hook.rerender({ open: false });
    expect(read()).toEqual(data(2));
  });

  it("a next page still loading when it closes does not land after the cut", async () => {
    const { client, hook, data, read } = setup(1);
    let land!: (page: string) => void;
    const observer = new InfiniteQueryObserver<string, Error, InfiniteData<string, string | null>, typeof key, string | null>(client, {
      queryKey: key,
      queryFn: () => new Promise<string>((resolve) => (land = resolve)),
      initialPageParam: null,
      getNextPageParam: () => "c1",
      staleTime: Infinity,
    });
    const unsubscribe = observer.subscribe(() => {});
    hook.rerender({ open: true });
    const next = observer.fetchNextPage();
    hook.rerender({ open: false });
    land("side 2");
    await next;
    expect(read()).toEqual(data(1));
    unsubscribe();
  });

  it("leaves a closed dropdown's list alone", () => {
    const { client, hook, data, read } = setup(1);
    client.setQueryData(key, data(3)); // the page behind scrolled
    hook.rerender({ open: false });
    expect(read()).toEqual(data(3));
  });
});
