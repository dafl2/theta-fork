import { describe, it, expect, vi } from "vitest";
import { ThetaError, type UserProfile } from "@theta/api-client";

/**
 * WHAT A PROFILE LINK TELLS SOMEBODY WHO IS NOT SIGNED IN — OSO-695
 *
 * `middleware.ts` lets crawlers and link unfurlers through without a session,
 * so `generateMetadata` is read by exactly the caller the product owner ruled
 * must get no person out of Theta. `GET /users/{id}` answers that caller 401
 * when the id names an active account and the same old 404 when it does not
 * (the route resolves the id BEFORE it refuses — see its visibility note).
 * This pins both halves: the 401 becomes the generic card rather than
 * anything with a name, a bio or a face on it — with no profile seeded into
 * the client — and the 404 is still a real `notFound()`, so a nonexistent or
 * deleted profile is not soft-404'd under a 200 and can be de-indexed.
 */

const user = vi.fn<(id: number) => Promise<UserProfile>>();
vi.mock("@/lib/api/theta-server", () => ({
  thetaServerApi: async () => ({ user }),
}));

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  unstable_rethrow: () => {},
}));

vi.mock("../[id]/ProfileClient", () => ({ default: () => null }));

import ProfilePage, { generateMetadata } from "../[id]/page";

const params = (id: string) => ({ params: Promise.resolve({ id }) });

const signedOut = () =>
  new ThetaError({ code: "unauthenticated", message: "Du skal være logget ind.", status: 401 });

// Each case sets the implementation outright, with no `mockReset` between
// them: a reset mock given a throwing implementation reports the throw as an
// unhandled error even though `loadProfile` catches it (see EventMetadata).

describe("profile metadata", () => {
  it("names the person to a signed-in reader", async () => {
    user.mockImplementation(async () => ({
      name: "Rigtig Bruger",
      bioText: "En kort bio",
      avatar: { small: "/s.png", medium: "/m.png", large: "/l.png" },
    }) as UserProfile);

    const meta = await generateMetadata(params("181"));
    expect(meta.title).toBe("Rigtig Bruger");
  });

  it("gives an anonymous reader the generic card — no name, no bio, no avatar", async () => {
    user.mockImplementation(async () => {
      throw signedOut();
    });

    const meta = await generateMetadata(params("181"));

    expect(meta.title).toEqual({ absolute: "Theta" });
    expect(meta.openGraph?.title).toBe("Theta");
    expect(JSON.stringify(meta)).not.toContain("/l.png");
  });

  it("renders the page for an anonymous reader, seeded with nothing — not a 404", async () => {
    user.mockImplementation(async () => {
      throw signedOut();
    });

    const page = await ProfilePage(params("181"));

    expect(page.props.initialProfile).toBeNull();
  });

  /**
   * The other half of the anonymous contract: an id that names nobody is the
   * 404 it always was. Were the 401 thrown before the id lookup, every id in
   * the space would render the generic card under a 200 — a soft-404 across
   * the whole directory, and no way to de-index a deleted profile.
   */
  it("still 404s an anonymous reader on an id that names nobody", async () => {
    user.mockImplementation(async () => {
      throw new ThetaError({ code: "notFound", message: "Blev ikke fundet.", status: 404 });
    });

    await expect(ProfilePage(params("999999"))).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(generateMetadata(params("999999"))).resolves.toMatchObject({
      title: { absolute: "Theta" },
    });
  });
});
