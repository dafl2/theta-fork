import { describe, expect, it } from "vitest";
import { truncateIp } from "../src/auth/ip.ts";
import { summarizeUserAgent } from "../src/auth/user-agent.ts";

describe("truncateIp", () => {
  it.each([
    ["203.0.113.77", "203.0.113.0"],
    ["::ffff:203.0.113.77", "203.0.113.0"],
    ["2001:db8:1234:5678::1", "2001:db8:1234::"],
    ["2001:0db8:0001:0002:0003:0004:0005:0006", "2001:db8:1::"],
    ["fe80::1%eth0", "fe80:0:0::"],
    ["::1", "0:0:0::"],
    ["64:ff9b::192.0.2.33", "64:ff9b:0::"],
  ])("%s → %s", (input, expected) => {
    expect(truncateIp(input)).toBe(expected);
  });

  it.each([null, undefined, "", "not-an-ip", "999.1.1.1"])("%s → null", (input) => {
    expect(truncateIp(input)).toBeNull();
  });
});

describe("summarizeUserAgent", () => {
  it.each([
    ["Mozilla/5.0 (X11; Linux x86_64; rv:131.0) Gecko/20100101 Firefox/131.0", "Firefox / Linux"],
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36", "Chrome / Windows"],
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36 Edg/129.0.0.0", "Edge / Windows"],
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15", "Safari / macOS"],
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1", "Safari / iOS"],
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/129.0 Mobile/15E148 Safari/604.1", "Chrome / iOS"],
    ["Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36", "Samsung Internet / Android"],
    ["Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36", "Chrome / ChromeOS"],
    ["curl/8.5.0", "Other / Other"],
  ])("%s", (ua, expected) => {
    expect(summarizeUserAgent(ua)).toBe(expected);
  });

  it.each(["Firefox / Linux", "Safari / iOS", "Chrome / Android", "Other / Other"])(
    "leaves its own summary %s unchanged",
    (summary) => {
      expect(summarizeUserAgent(summary)).toBe(summary);
    },
  );

  it("is null for nothing", () => {
    expect(summarizeUserAgent(null)).toBeNull();
    expect(summarizeUserAgent("   ")).toBeNull();
  });
});
