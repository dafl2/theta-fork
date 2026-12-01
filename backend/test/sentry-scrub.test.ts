import type { ErrorEvent } from "@sentry/node";
import { describe, expect, it } from "vitest";
import { scrubEvent, stripQueryParams } from "../src/sentry.ts";

/**
 * OSO-852 — what `beforeSend` removes from every event. The SDK attaches the
 * request it was raised in, and on this service a request carries a session
 * cookie in its headers and a password, a MitID id token or an authorization
 * code in its body.
 */
describe("scrubEvent", () => {
  it("removes session credentials and the request body, and keeps the rest", () => {
    const event = scrubEvent({
      type: undefined,
      request: {
        url: "https://api.theta.dk/api/v1/me/identity-verification",
        method: "POST",
        headers: { Cookie: "_t=secret", authorization: "Bearer x", "x-csrf-token": "c", "user-agent": "ua" },
        cookies: { _t: "secret" },
        data: { idToken: "eyJ.cpr.sig" },
      },
    } as ErrorEvent);

    expect(event.request).toEqual({
      url: "https://api.theta.dk/api/v1/me/identity-verification",
      method: "POST",
      headers: { "user-agent": "ua" },
    });
  });

  it("removes the position from the url and every query_string shape (OSO-1342)", () => {
    const url = "https://api.theta.dk/api/v1/groups/near?lat=56.1527&lng=10.2039&x=1";
    const scrub = (query_string: unknown) =>
      scrubEvent({ type: undefined, request: { url, query_string } } as ErrorEvent).request!;
    expect(scrub("lat=56.1527&lng=10.2039&x=1").url).toBe("https://api.theta.dk/api/v1/groups/near?x=1");
    expect(scrub("lat=56.1527&lng=10.2039&x=1").query_string).toBe("x=1");
    expect(scrub("lat=56.1527&lng=10.2039").query_string).toBe("");
    expect(scrub({ lat: "56.1527", lng: "10.2039", x: "1" }).query_string).toEqual({ x: "1" });
    expect(scrub([["lat", "56.1527"], ["x", "1"]]).query_string).toEqual([["x", "1"]]);
  });

  it("removes the typed address from /places/search events but not q elsewhere", () => {
    const scrub = (url: string, query_string: unknown) =>
      scrubEvent({ type: undefined, request: { url, query_string } } as ErrorEvent).request!;
    const places = "https://api.theta.dk/api/v1/places/search?q=Vestergade%2012";
    expect(scrub(places, "q=Vestergade%2012").url).toBe("https://api.theta.dk/api/v1/places/search");
    expect(scrub(places, "q=Vestergade%2012").query_string).toBe("");
    expect(scrub(places, { q: "Vestergade 12" }).query_string).toEqual({});
    expect(scrub(places, [["q", "Vestergade 12"]]).query_string).toEqual([]);
    const other = "https://api.theta.dk/api/v1/groups?q=Vest";
    expect(scrub(other, "q=Vest").url).toBe(other);
    expect(scrub(other, "q=Vest").query_string).toBe("q=Vest");
  });

  it("drops the query from http breadcrumbs (typed address, provider token) (OSO-1342)", () => {
    const event = scrubEvent({
      type: undefined,
      breadcrumbs: [
        {
          category: "http",
          data: { url: "https://api.dataforsyningen.dk/husnummer?q=R&token=SECRET", "http.query": "?q=R&token=SECRET", status_code: 503 },
        },
        { category: "console", data: { url: "x?a=1", "http.query": "kept" } },
      ],
    } as ErrorEvent);
    expect(event.breadcrumbs![0]!.data).toEqual({ url: "https://api.dataforsyningen.dk/husnummer", status_code: 503 });
    expect(event.breadcrumbs![1]!.data).toEqual({ url: "x?a=1", "http.query": "kept" });
  });

  it("cuts a Drizzle params tail from exception values (OSO-1342)", () => {
    const event = scrubEvent({
      type: undefined,
      exception: { values: [{ value: "Failed query: select 1 where a = $1\nparams: 56.15,10.20" }, { value: "plain" }] },
    } as ErrorEvent);
    expect(event.exception!.values!.map((v) => v.value)).toEqual(["Failed query: select 1 where a = $1", "plain"]);
    expect(stripQueryParams("no tail")).toBe("no tail");
  });
});
