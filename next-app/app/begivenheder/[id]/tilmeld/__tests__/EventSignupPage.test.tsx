import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";

/**
 * OSO-785: an event's sign-up page of its own. The event and a way to sign
 * up — the form signed out, the RSVP button signed in — and never the
 * discussion or who is coming.
 */

vi.mock("next/link", () => ({
  __esModule: true,
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));
let signedIn: boolean | undefined = false;
vi.mock("@/lib/hooks/useCurrentUser", () => ({
  useCurrentUser: () => ({
    data: signedIn ? { id: 3, username: "ada", name: "Ada Lund", avatar_template: "/a/{size}.png" } : null,
  }),
}));
const logout = vi.fn();
let logoutLandsOn: string | null | undefined;
vi.mock("@/lib/hooks/useLogout", () => ({
  useLogout: (landOn: string | null) => {
    logoutLandsOn = landOn;
    return logout;
  },
}));
vi.mock("@/lib/hooks/useSignedIn", () => ({ useSignedIn: () => signedIn }));
let event: Record<string, unknown> | undefined;
let loading = false;
const mutate = vi.fn();
let rsvpJoin: boolean | undefined;
vi.mock("@/lib/hooks/useEvents", () => ({
  useV1Event: () => ({ data: event, isLoading: loading }),
  useV1Rsvp: (_id: number, o: { joinGroup?: boolean }) => {
    rsvpJoin = o.joinGroup;
    return { mutate, isPending: false };
  },
}));
vi.mock("@/components/EventSignupForm", () => ({
  EventSignupForm: ({ here }: { here: string }) => <div data-testid="signup-form" data-here={here} />,
  // The same form, as and locked to the signed-in account (OSO-1577); its own test is EventDetailClient's.
  GuestSignupForm: () => <div data-testid="guest-signup-form" />,
}));

vi.mock("@/components/EventMapView", () => ({ default: () => <div data-testid="map" /> }));

import { renderToString } from "react-dom/server";
import { EventSignupPage } from "../EventSignupPage";
import { setVerificationRule } from "@/lib/verificationSheet";

const base = {
  id: 8,
  title: "Sommerfest",
  startsAt: "2026-07-11T15:00:00.000Z",
  endsAt: null,
  location: "Værkstedet",
  locationUrl: null,
  description: "Kom og vær med",
  faq: [],
  descriptionHtml: null,
  coverUrl: null,
  capacity: null,
  openSignup: true,
  myRsvp: null,
  groups: [{ id: 1, slug: "1", name: "Claudes Værksted" }],
  signupGroup: { id: 1, slug: "1", name: "Claudes Værksted", joinsAsRequest: true, viewerStatus: null, offerJoin: false },
  createdBy: { id: 5, name: "Thea", avatar: { small: "", medium: "", large: "" } },
  editors: [{ id: 6, name: "Bo", avatar: { small: "", medium: "", large: "" } }],
  hostGroup: null,
  rsvpSummary: { goingCount: 3, interestedCount: 1, notGoingCount: 0 },
  can: { rsvp: false, rsvpGoing: false, edit: false, delete: false, comment: false, commentWithAttachment: false, readDiscussion: false },
};

beforeEach(() => {
  mutate.mockReset();
  signedIn = false;
  event = { ...base };
  loading = false;
});

describe("/begivenheder/[id]/tilmeld", () => {
  it("shows the event and the form, and nothing about who is coming", () => {
    render(<EventSignupPage eventId={8} />);
    expect(screen.getByRole("heading", { level: 1, name: "Sommerfest" })).toBeDefined();
    // The event page's organizers (OSO-1228): the creator and the co-editors…
    expect(screen.getByText("Arrangeret af Thea, Bo")).toBeDefined();
    expect(screen.getByText("Kom og vær med")).toBeDefined();
    expect(screen.getByTestId("signup-form").getAttribute("data-here")).toBe("/begivenheder/8/tilmeld");
    expect(screen.queryByText(/Deltager/)).toBeNull();
    expect(screen.queryByText(/Snak|Diskussion/)).toBeNull();
  });

  it("shows the pin as a map, the address and a route link when the event has one", async () => {
    event = { ...base, point: { lat: 56.1527, lng: 10.2039 }, address: "Thoravej 29, 2400 København NV" };
    render(<EventSignupPage eventId={8} />);
    expect(await screen.findByTestId("map")).toBeDefined();
    expect(screen.getByRole("group", { name: "Kort over Thoravej 29, 2400 København NV" })).toBeDefined();
    const address = screen.getByText("Thoravej 29, 2400 København NV");
    expect(address.closest("li")?.previousElementSibling?.textContent).toContain("Værkstedet");
    expect(address.compareDocumentPosition(screen.getByTestId("map")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const link = screen.getByRole("link", { name: "Vis rute" });
    expect(link.getAttribute("href")).toBe("https://www.openstreetmap.org/directions?to=56.1527,10.2039");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("names the map after the place when there is no address", () => {
    event = { ...base, point: { lat: 1, lng: 2 }, address: null };
    render(<EventSignupPage eventId={8} />);
    expect(screen.getByRole("group", { name: "Kort over stedet" })).toBeDefined();
  });

  it("shows no map or route link without a pin", () => {
    event = { ...base, point: null, address: null };
    render(<EventSignupPage eventId={8} />);
    expect(screen.queryByTestId("map")).toBeNull();
    expect(screen.queryByRole("link", { name: "Vis rute" })).toBeNull();
  });

  it("shows the FAQ to a stranger, folded, when the event has one (OSO-1227)", () => {
    event = {
      ...base,
      faq: [{ question: "Er der parkering?", answer: "Ja", answerHtml: "<p>Ja</p>", answerBlocks: [] }],
    };
    render(<EventSignupPage eventId={8} />);
    expect(screen.getByRole("heading", { name: "Spørgsmål og svar" })).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Er der parkering?" }));
    expect(screen.getByText("Ja")).toBeDefined();
  });

  it("names the organizing group alone, when a group organizes it (OSO-1228)", () => {
    event = { ...base, hostGroup: { id: 1, slug: "1", name: "Claudes Værksted", imageUrl: null } };
    render(<EventSignupPage eventId={8} />);
    expect(screen.getByText("Arrangeret af Claudes Værksted")).toBeDefined();
    expect(screen.queryByText(/Thea/)).toBeNull();
  });

  it("counts the places left, and says full instead of offering the form", () => {
    event = { ...base, capacity: 5 };
    const { unmount } = render(<EventSignupPage eventId={8} />);
    expect(screen.getByText("2 pladser tilbage")).toBeDefined();
    unmount();

    event = { ...base, capacity: 3 };
    render(<EventSignupPage eventId={8} />);
    expect(screen.getByText("Begivenheden er fuld")).toBeDefined();
    expect(screen.queryByTestId("signup-form")).toBeNull();
  });

  it("says sign-up is closed when it is", () => {
    event = { ...base, openSignup: false };
    render(<EventSignupPage eventId={8} />);
    expect(screen.getByText("Der er lukket for tilmelding.")).toBeDefined();
    expect(screen.queryByTestId("signup-form")).toBeNull();
  });

  it("signed in: one big Tilmeld button, the join box ticked, and the way to the event", () => {
    signedIn = true;
    event = {
      ...base,
      signupGroup: { ...base.signupGroup, offerJoin: true },
      can: { ...base.can, rsvp: true, rsvpGoing: true },
    };
    render(<EventSignupPage eventId={8} />);
    expect(screen.getByRole("checkbox")).toBeDefined();
    expect(rsvpJoin).toBe(true);
    // Whose sign-up this is, and the way out that stays on the page.
    expect(screen.getByText("Du er ved at tilmelde dig som")).toBeDefined();
    expect(screen.getByText("Ada Lund")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "(Log ud)" }));
    expect(logout).toHaveBeenCalled();
    expect(logoutLandsOn).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Tilmeld" }));
    expect(mutate).toHaveBeenCalledWith("going", expect.anything());
    expect(screen.getByRole("link", { name: "Se begivenheden på Theta" }).getAttribute("href")).toBe("/begivenheder/8");
    expect(screen.queryByTestId("signup-form")).toBeNull();
  });

  it("signed in and going: says so, and offers no join box", () => {
    signedIn = true;
    event = {
      ...base,
      myRsvp: "going",
      signupGroup: { ...base.signupGroup, offerJoin: true },
      can: { ...base.can, rsvp: true, rsvpGoing: true },
    };
    render(<EventSignupPage eventId={8} />);
    expect(screen.getByText("Du er tilmeldt")).toBeDefined();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("button", { name: "Tilmeld" })).toBeNull();
  });

  it("an event this reader may not open is not found", () => {
    event = undefined;
    render(<EventSignupPage eventId={8} />);
    expect(screen.getByText(/findes ikke/)).toBeDefined();
  });

  it("signed in on a full event: says so, and offers interested instead", () => {
    signedIn = true;
    event = { ...base, capacity: 3, can: { ...base.can, rsvp: true, rsvpGoing: false } };
    render(<EventSignupPage eventId={8} />);
    expect(screen.getByText("Begivenheden er fuld")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Skriv mig op som interesseret" }));
    expect(mutate).toHaveBeenCalledWith("interested", expect.anything());
  });
});

/**
 * OSO-1577: signed in but read-only until verified. The app opens this page
 * for exactly them, and the signed-in button would only be refused.
 */
describe("/begivenheder/[id]/tilmeld, signed in but not verified", () => {
  const READ_ONLY = { isVerified: false, method: null, requiredFrom: "2027-01-15", enforced: true } as const;
  const open = { ...base, isPubliclyVisible: true, can: { ...base.can, rsvp: true, rsvpGoing: true } };
  afterEach(() => setVerificationRule(undefined));

  it("signs up as a guest, as themselves, instead of the button the server refuses", () => {
    signedIn = true;
    event = open;
    setVerificationRule(READ_ONLY);
    render(<EventSignupPage eventId={8} />);
    expect(screen.getByTestId("guest-signup-form")).toBeDefined();
    expect(screen.getByText("Du er ikke verificeret endnu, så du tilmelder dig som gæst.")).toBeDefined();
    expect(screen.queryByText("Du er ved at tilmelde dig som")).toBeNull();
    expect(screen.queryByTestId("signup-form")).toBeNull();
  });

  it("keeps the signed-in way where a visitor could not sign up: not publicly visible, or already answered", () => {
    signedIn = true;
    setVerificationRule(READ_ONLY);
    event = { ...open, isPubliclyVisible: false };
    const first = render(<EventSignupPage eventId={8} />);
    expect(screen.queryByTestId("guest-signup-form")).toBeNull();
    expect(screen.getByText("Du er ved at tilmelde dig som")).toBeDefined();
    first.unmount();

    event = { ...open, myRsvp: "going" };
    render(<EventSignupPage eventId={8} />);
    expect(screen.queryByTestId("guest-signup-form")).toBeNull();
  });

  it("is the signed-in page for somebody verified", () => {
    signedIn = true;
    event = open;
    render(<EventSignupPage eventId={8} />);
    expect(screen.queryByTestId("guest-signup-form")).toBeNull();
    expect(screen.getByText("Du er ved at tilmelde dig som")).toBeDefined();
  });
});

describe("/begivenheder/[id]/tilmeld — the Tilmeld dig bar", () => {
  let report: (entry: Partial<IntersectionObserverEntry>) => void;
  beforeEach(() => {
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(cb: IntersectionObserverCallback) {
          report = (entry) => cb([entry as IntersectionObserverEntry], this as unknown as IntersectionObserver);
        }
        observe() {}
        disconnect() {}
      },
    );
    return () => vi.unstubAllGlobals();
  });

  const bar = () => screen.getByRole("button", { name: "Tilmeld dig", hidden: true }).closest(".fixed")!;

  it("shows while the form is below the screen, and takes the reader down to it", () => {
    render(<EventSignupPage eventId={8} />);
    expect(bar().hasAttribute("inert")).toBe(true);

    act(() => report({ isIntersecting: false, boundingClientRect: { top: 900 } as DOMRect }));
    expect(bar().hasAttribute("inert")).toBe(false);

    const form = screen.getByTestId("signup-form").parentElement!;
    const scroll = vi.spyOn(form, "scrollIntoView");
    fireEvent.click(screen.getByRole("button", { name: "Tilmeld dig" }));
    expect(scroll).toHaveBeenCalledWith(expect.objectContaining({ block: "start" }));
    expect(document.activeElement).toBe(form);

    // On screen, or scrolled past: no bar.
    act(() => report({ isIntersecting: true, boundingClientRect: { top: 300 } as DOMRect }));
    expect(bar().hasAttribute("inert")).toBe(true);
    act(() => report({ isIntersecting: false, boundingClientRect: { top: -400 } as DOMRect }));
    expect(bar().hasAttribute("inert")).toBe(true);
  });

  it("is not there when there is nothing to sign up with", () => {
    event = { ...base, openSignup: false };
    render(<EventSignupPage eventId={8} />);
    expect(screen.queryByRole("button", { name: "Tilmeld dig", hidden: true })).toBeNull();
  });
});

/**
 * 2026-11-18: in a browser that cannot run the page's scripts, the server's
 * loading frame is all there is — an empty card. The server's HTML says to try
 * another browser; once the page runs, that line is gone.
 */
describe("while the event is on its way", () => {
  const hint = /Kommer siden ikke frem\?/;

  it("the server's HTML says to try another browser", () => {
    loading = true;
    event = undefined;
    expect(renderToString(<EventSignupPage eventId={8} />)).toMatch(hint);
  });

  it("is gone once the page runs in the browser", () => {
    loading = true;
    event = undefined;
    render(<EventSignupPage eventId={8} />);
    expect(screen.queryByText(hint)).toBeNull();
  });
});
