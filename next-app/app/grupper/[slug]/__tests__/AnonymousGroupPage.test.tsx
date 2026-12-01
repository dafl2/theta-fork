import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { Suspense } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ThetaError, type Group } from "@theta/api-client";
import GroupFeedClient from "../GroupFeedClient";
import GroupLayoutClient from "../GroupLayoutClient";

/**
 * THE SIGNED-OUT READER OF A GROUP PAGE (OSO-698, on OSO-695's model).
 *
 * `middleware.ts` no longer bounces a signed-out browser off `/grupper/...`,
 * so these components now render for a viewer with no session — a case they
 * were built for (#396) but that no browser could reach before. What must
 * hold, per the privacy policy's "Hvem kan se hvad":
 *
 *  - a PUBLIC group's posts render read-only: `can.readContent` is true for
 *    an anonymous viewer, `can.createPost` is not, so the cards appear and
 *    the composer does not;
 *  - a PRIVATE group shows its shell and the request-access card, because the
 *    API serves the group document to a stranger but 404s its posts;
 *  - a SECRET group is "findes ikke" — the API's 404 is the whole answer, and
 *    the page must not dress it up as an error worth retrying.
 *
 * The access decisions themselves are the backend's (`can.*`, and the 404);
 * what is pinned here is that the pages render the ARM those answers select,
 * rather than assuming a session exists.
 */

vi.mock("@/lib/hooks/useTitle", () => ({ useTitle: () => {} }));

vi.mock("@/components/PostCard", () => ({
  PostCard: () => <div data-testid="post-card" />,
}));
vi.mock("@/components/PostComposer", () => ({
  PostComposer: () => <div data-testid="composer" />,
}));
vi.mock("@/components/GroupInfoSidebar", () => ({
  GroupInfoSidebar: () => <aside data-testid="group-sidebar" />,
}));
vi.mock("@/components/GroupWelcomeCard", () => ({
  GroupWelcomeCard: () => <div data-testid="welcome-card" />,
}));
vi.mock("@/components/GroupHeader", () => ({
  GroupHeader: ({ group }: { group: Group }) => (
    <header data-testid="group-header">{group.name}</header>
  ),
}));
vi.mock("@/components/GroupAdminSidebar", () => ({
  adminNavItem: () => undefined,
}));
vi.mock("@/lib/hooks/useMembers", () => ({
  useUpdateMembership: () => ({ mutate: vi.fn() }),
}));

const groupState: { data: unknown; isLoading: boolean; error: unknown } = {
  data: undefined,
  isLoading: false,
  error: null,
};
const postsState: { data: unknown; isLoading: boolean } = {
  data: undefined,
  isLoading: false,
};

vi.mock("@/lib/hooks/useGroupPage", () => ({
  knownGroup: () => null,
  useV1Group: () => ({ ...groupState, refetch: vi.fn() }),
  useV1GroupPosts: () => ({
    ...postsState,
    fetchNextPage: vi.fn(),
    hasNextPage: false,
    isFetchingNextPage: false,
  }),
}));

/** A group document as the API answers it for a viewer with NO session. */
function anonymousGroup(overrides: Partial<Group> = {}) {
  return {
    id: 1,
    slug: "havehjaelp",
    name: "Havehjælp",
    privacyLevel: "public_group",
    allowAnonymousPosts: false,
    unreadCount: 0,
    viewerMembership: null,
    can: { readContent: true, createPost: false, join: false },
    ...overrides,
  } as unknown as Group;
}

async function renderFeed() {
  await act(async () => {
    render(
      <Suspense fallback={null}>
        <GroupFeedClient params={Promise.resolve({ slug: "havehjaelp" })} />
      </Suspense>,
    );
  });
}

beforeEach(() => {
  groupState.data = undefined;
  groupState.error = null;
  groupState.isLoading = false;
  postsState.data = undefined;
  postsState.isLoading = false;
});

describe("a signed-out reader of a public group", () => {
  it("gets the posts, read-only — no composer without a session", async () => {
    groupState.data = anonymousGroup();
    postsState.data = {
      pages: [
        {
          items: [{ id: 7 }, { id: 8 }],
          nextCursor: null,
          prevCursor: null,
          hasMore: false,
        },
      ],
    };
    await renderFeed();

    expect(screen.getAllByTestId("post-card")).toHaveLength(2);
    expect(screen.queryByTestId("composer")).toBeNull();
  });
});

describe("a signed-out visitor to a private group", () => {
  it("gets the shell and the request-access card, not the posts", async () => {
    groupState.data = anonymousGroup({
      privacyLevel: "private_group",
      can: { readContent: false, createPost: false, join: false },
    } as Partial<Group>);
    await renderFeed();

    expect(screen.getByText("Privat gruppe")).toBeInTheDocument();
    expect(screen.queryByTestId("post-card")).toBeNull();
    expect(screen.queryByTestId("composer")).toBeNull();
  });
});

describe("a signed-out visitor to a secret group", () => {
  it('renders "findes ikke" for the API\'s 404, with no retry', async () => {
    groupState.error = new ThetaError({
      code: "notFound",
      message: "Findes ikke.",
      status: 404,
    });
    await act(async () => {
      render(
        <Suspense fallback={null}>
          <QueryClientProvider client={new QueryClient()}>
            <GroupLayoutClient params={Promise.resolve({ slug: "hemmelig" })}>
              <div data-testid="section-content" />
            </GroupLayoutClient>
          </QueryClientProvider>
        </Suspense>,
      );
    });

    expect(screen.getByText("Gruppen findes ikke")).toBeInTheDocument();
    expect(screen.queryByTestId("section-content")).toBeNull();
    expect(screen.queryByRole("button", { name: /Prøv igen/ })).toBeNull();
  });
});
