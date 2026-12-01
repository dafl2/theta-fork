import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { knownPerson } from "../knownPerson";
import { ProfileLoading } from "@/components/ProfileLoading";

const avatar = { small: "/s.png", medium: "/m.png", large: "/l.png" };
const page = <T,>(items: T[]) => ({ pages: [{ items, nextCursor: null, hasMore: false }], pageParams: [null] });

describe("a person this browser knows", () => {
  it("comes from a profile read before, else a member list, and from nowhere else", () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(["v1", "user", 7, null], { id: 7, name: "Bo", avatar });
    queryClient.setQueryData(["v1", "members", "strik", "", "", "", false, 0, "", ""], page([{ user: { id: 8, name: "Ida", avatar } }]));
    expect(knownPerson(queryClient, 7)).toEqual({ name: "Bo", avatar });
    expect(knownPerson(queryClient, 8)).toEqual({ name: "Ida", avatar });
    expect(knownPerson(queryClient, 9)).toBeNull();
  });

  it("has their face and name in the profile's loading view at once", () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(["v1", "members", "strik"], page([{ user: { id: 8, name: "Ida", avatar } }]));
    render(
      <QueryClientProvider client={queryClient}>
        <ProfileLoading userId={8} />
      </QueryClientProvider>,
    );
    expect(screen.getByRole("heading", { name: "Ida" })).toBeTruthy();
    expect(screen.getByRole("img", { name: "Ida" }).getAttribute("src")).toBe("/l.png");
  });
});
