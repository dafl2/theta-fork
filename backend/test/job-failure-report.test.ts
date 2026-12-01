import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * OSO-1266: a job that failed is reported on its LAST attempt only. A mail
 * that failed on a DNS blip and went out on the retry raised THETA-APP-12.
 */

vi.mock("../src/sentry.ts", () => ({ reportError: vi.fn() }));

const { reportJobFailure } = await import("../src/modules/notifications/jobPool.ts");
const { reportError } = await import("../src/sentry.ts");

const err = new Error("fetch failed");

afterEach(() => {
  vi.mocked(reportError).mockClear();
  vi.restoreAllMocks();
});

describe("reportJobFailure", () => {
  it("logs an attempt pg-boss will retry, and does not report it", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const retryCount of [0, 1, 2]) {
      reportJobFailure("theta.mail", { id: "j", retryCount, retryLimit: 3 }, err);
    }
    expect(reportError).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("attempt 3 of 4"), err);
  });

  it("reports the last attempt, after which pg-boss dead-letters the job", () => {
    reportJobFailure("theta.mail", { id: "j", retryCount: 3, retryLimit: 3 }, err);
    expect(reportError).toHaveBeenCalledWith(err, { where: "job:theta.mail" });
  });

  it("reports the only attempt of a job that has no retries", () => {
    reportJobFailure("theta.app-webhook", { id: "j", retryCount: 0, retryLimit: 0 }, err);
    expect(reportError).toHaveBeenCalledTimes(1);
  });
});
