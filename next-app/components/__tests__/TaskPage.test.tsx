import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/anmeld",
}));
vi.mock("@/lib/hooks/useTitle", () => ({ useTitle: () => {} }));

import { TaskPage } from "../TaskPage";
import { conversationKey } from "@/lib/hooks/useConversation";
import { __resetRouteHistory, recordRoute } from "@/lib/routeHistory";

afterEach(() => __resetRouteHistory());

function renderPage(qc = new QueryClient()) {
  return render(
    <QueryClientProvider client={qc}>
      <TaskPage title="Anmeld for spam" back={{ href: "/beskeder", label: "Beskeder" }}>
        <p>form</p>
      </TaskPage>
    </QueryClientProvider>,
  );
}

/** OSO-1532: a task page's back link names where it goes, never "Tilbage". */
describe("TaskPage — the way back", () => {
  it("names the conversation it came from, and steps back to it", () => {
    const qc = new QueryClient();
    qc.setQueryData(conversationKey(4), { id: 4, name: "Haveholdet", participants: [] });
    recordRoute("/beskeder/4");
    recordRoute("/anmeld");
    renderPage(qc);
    const link = screen.getByRole("link", { name: "Tilbage til Haveholdet" });
    expect(link).toHaveAttribute("href", "/beskeder/4");
    expect(link).toHaveTextContent("Haveholdet");
  });

  it("opened cold, names the place it falls back to, as a link up", () => {
    renderPage();
    const link = screen.getByRole("link", { name: "Beskeder" });
    expect(link).toHaveAttribute("href", "/beskeder");
  });
});

describe("TaskPage — a page behind it cannot name", () => {
  it("still steps back to it, named by its kind", () => {
    recordRoute("/opslag/5");
    recordRoute("/anmeld");
    renderPage();
    expect(screen.getByRole("link", { name: "Tilbage til Opslag" })).toHaveAttribute("href", "/opslag/5");
  });

  it("calls a page it knows nothing of the previous page, and still steps back to it", () => {
    recordRoute("/om");
    recordRoute("/anmeld");
    renderPage();
    expect(screen.getByRole("link", { name: "Tilbage til Forrige side" })).toHaveAttribute("href", "/om");
  });

  it("does not stumble on a malformed address behind it", () => {
    recordRoute("/grupper/%E0%A4%A");
    recordRoute("/anmeld");
    renderPage();
    expect(screen.getByRole("link", { name: "Tilbage til Gruppe" })).toHaveAttribute("href", "/grupper/%E0%A4%A");
  });
});
