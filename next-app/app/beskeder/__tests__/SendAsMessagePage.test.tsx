import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";

const search = vi.hoisted(() => ({ value: "" }));
const group = vi.hoisted(() => ({ value: { data: undefined as unknown, isError: false } }));
const formProps = vi.hoisted(() => ({ last: null as null | { members?: { slug: string; name: string }; link: string } }));

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(search.value) }));
vi.mock("@/lib/hooks/useGroupPage", () => ({ useV1Group: () => group.value }));
vi.mock("@/lib/hooks/useHydrated", () => ({ useHydrated: () => true }));
vi.mock("@/components/TaskPage", () => ({
  TaskPage: ({ title, children }: { title: string; children: ReactNode }) => (
    <div>
      <h1>{title}</h1>
      {children}
    </div>
  ),
  useLeaveTaskPage: () => () => {},
}));
vi.mock("@/components/SendPostDialog", () => ({
  SendPostForm: (props: { members?: { slug: string; name: string }; link: string }) => {
    formProps.last = props;
    return <p>form</p>;
  },
}));

import SendAsMessagePage from "../send/page";

beforeEach(() => {
  formProps.last = null;
  group.value = { data: undefined, isError: false };
});

/** "Send opslag som besked" on a phone: the page around the dialog's form (OSO-1311, OSO-1532). */
describe("Send som besked's page", () => {
  it("is titled after what it sends, with the link in the message", () => {
    search.value = "del=%2Fgrupper%2Fhaven";
    render(<SendAsMessagePage />);
    expect(screen.getByRole("heading", { name: "Send gruppe som besked" })).toBeInTheDocument();
    expect(formProps.last?.link).toBe(`${window.location.origin}/grupper/haven`);
  });

  it("shares only our own posts' and groups' addresses", () => {
    search.value = `del=${encodeURIComponent("https://example.com/x")}`;
    render(<SendAsMessagePage />);
    expect(screen.getByRole("alert")).toHaveTextContent("Linket kan ikke deles herfra.");
    expect(formProps.last).toBeNull();
  });

  it("offers nobody while a members-only post's group loads, then only its members", () => {
    search.value = "del=%2Fopslag%2F5&blandt=haven";
    const { rerender } = render(<SendAsMessagePage />);
    expect(formProps.last).toBeNull();

    group.value = { data: { slug: "haven", name: "Haven", viewerMembership: { status: "active" } }, isError: false };
    rerender(<SendAsMessagePage />);
    expect(formProps.last?.members).toEqual({ slug: "haven", name: "Haven" });
  });

  it("says so when the group cannot be found, rather than offering everyone", () => {
    search.value = "del=%2Fopslag%2F5&blandt=haven";
    group.value = { data: undefined, isError: true };
    render(<SendAsMessagePage />);
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(formProps.last).toBeNull();
  });
});
