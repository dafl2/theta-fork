import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { config, resetConfig } from "../src/config.ts";
import { currentLlmClient, LlmError, NETWORK_RETRY_DELAY_MS } from "../src/modules/llm-bot/client.ts";

/**
 * ============================================================================
 * THE LLM CLIENT — request shape out, response parsing in
 * ============================================================================
 *
 * A real HTTP server, not a mocked `fetch` — same reasoning as
 * `test/media.test.ts`'s fake S3 and `modules/feedback/transcription.ts`'s
 * own precedent: this is a thin wire adapter, and the wire shape is the
 * thing worth proving.
 */

let fake: Server;
let endpoint: string;
let received: { headers: Record<string, string>; body: unknown } | null = null;
/** `"hang up"`: close the socket without an answer — a network error at the client. */
let respond: (req: unknown) => { status: number; body: unknown } | "hang up" = () => ({
  status: 200,
  body: { choices: [{ message: { content: "hej" } }] },
});

beforeAll(async () => {
  fake = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const bodyText = Buffer.concat(chunks).toString("utf8");
      let body: unknown = null;
      try {
        body = bodyText ? JSON.parse(bodyText) : null;
      } catch {
        // left null — the malformed-body test reads `received` directly
      }
      received = { headers: req.headers as Record<string, string>, body };
      const answer = respond(body);
      if (answer === "hang up") {
        req.socket.destroy();
        return;
      }
      res.writeHead(answer.status, { "content-type": "application/json" });
      res.end(JSON.stringify(answer.body));
    });
  });
  await new Promise<void>((resolve) => fake.listen(0, "127.0.0.1", resolve));
  endpoint = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => fake.close(() => resolve()));
});

afterEach(() => {
  for (const key of [
    "THETA_LLM_BASE_URL",
    "THETA_LLM_API_KEY",
    "THETA_LLM_MODEL",
    "THETA_LLM_FALLBACK_MODEL",
    "THETA_LLM_TIMEOUT_MS",
  ]) {
    delete process.env[key];
  }
  resetConfig();
  respond = () => ({ status: 200, body: { choices: [{ message: { content: "hej" } }] } });
});

describe("the LLM client", () => {
  it("is unconfigured, and says so, when no env var is set", async () => {
    resetConfig();
    expect(config().llm).toBeNull();
    const client = currentLlmClient();
    expect(client.configured).toBe(false);
    await expect(client.chatCompletion({ messages: [], tools: [] })).rejects.toThrow(
      LlmError,
    );
  });

  it("sends the model, messages and Authorization header the config names", async () => {
    process.env.THETA_LLM_BASE_URL = endpoint;
    process.env.THETA_LLM_API_KEY = "sk-test-123";
    process.env.THETA_LLM_MODEL = "qwen3-8b";
    resetConfig();

    const client = currentLlmClient();
    expect(client.configured).toBe(true);

    const result = await client.chatCompletion({
      messages: [
        { role: "system", content: "Du er en bot." },
        { role: "user", content: "Hej!" },
      ],
      tools: [],
    });

    expect(result.content).toBe("hej");
    expect(result.toolCalls).toEqual([]);
    expect(received?.headers.authorization).toBe("Bearer sk-test-123");
    expect(received?.body).toMatchObject({
      model: "qwen3-8b",
      messages: [
        { role: "system", content: "Du er en bot." },
        { role: "user", content: "Hej!" },
      ],
    });
  });

  it("sends tool schemas in the endpoint's function-calling shape", async () => {
    process.env.THETA_LLM_BASE_URL = endpoint;
    process.env.THETA_LLM_API_KEY = "sk-test-123";
    process.env.THETA_LLM_MODEL = "qwen3-8b";
    resetConfig();

    await currentLlmClient().chatCompletion({
      messages: [{ role: "user", content: "Søg efter cykler" }],
      tools: [
        {
          name: "search_group",
          description: "Søg i gruppens opslag.",
          parameters: { type: "object", properties: { q: { type: "string" } }, required: ["q"] },
        },
      ],
    });

    expect(received?.body).toMatchObject({
      tools: [
        {
          type: "function",
          function: {
            name: "search_group",
            description: "Søg i gruppens opslag.",
            parameters: { type: "object", properties: { q: { type: "string" } }, required: ["q"] },
          },
        },
      ],
    });
  });

  it("parses tool_calls into ToolCall[]", async () => {
    process.env.THETA_LLM_BASE_URL = endpoint;
    process.env.THETA_LLM_API_KEY = "sk-test-123";
    process.env.THETA_LLM_MODEL = "qwen3-8b";
    resetConfig();

    respond = () => ({
      status: 200,
      body: {
        choices: [
          {
            message: {
              content: null,
              tool_calls: [
                { id: "call_1", type: "function", function: { name: "search_group", arguments: '{"q":"cykler"}' } },
              ],
            },
          },
        ],
      },
    });

    const result = await currentLlmClient().chatCompletion({ messages: [], tools: [] });
    expect(result.content).toBeNull();
    expect(result.toolCalls).toEqual([
      { id: "call_1", name: "search_group", arguments: '{"q":"cykler"}' },
    ]);
  });

  it("throws LlmError on a non-2xx response, not a raw fetch result", async () => {
    process.env.THETA_LLM_BASE_URL = endpoint;
    process.env.THETA_LLM_API_KEY = "sk-test-123";
    process.env.THETA_LLM_MODEL = "qwen3-8b";
    resetConfig();

    respond = () => ({ status: 500, body: { error: "boom" } });

    await expect(
      currentLlmClient().chatCompletion({ messages: [], tools: [] }),
    ).rejects.toThrow(LlmError);
  });

  it("throws LlmError on a response with no choices[0].message", async () => {
    process.env.THETA_LLM_BASE_URL = endpoint;
    process.env.THETA_LLM_API_KEY = "sk-test-123";
    process.env.THETA_LLM_MODEL = "qwen3-8b";
    resetConfig();

    respond = () => ({ status: 200, body: { choices: [] } });

    await expect(
      currentLlmClient().chatCompletion({ messages: [], tools: [] }),
    ).rejects.toThrow(LlmError);
  });

  it("fails closed, as LlmError, on a request that outlives THETA_LLM_TIMEOUT_MS", async () => {
    // A non-routable address (RFC 5737 TEST-NET-1): `AbortSignal.timeout`
    // aborts the fetch client-side after the budget regardless of what the
    // network does with the packet, so this is deterministic without
    // coordinating a delayed response from the fake server.
    process.env.THETA_LLM_BASE_URL = "http://192.0.2.1";
    process.env.THETA_LLM_API_KEY = "sk-test-123";
    process.env.THETA_LLM_MODEL = "qwen3-8b";
    process.env.THETA_LLM_TIMEOUT_MS = "50";
    resetConfig();

    await expect(
      currentLlmClient().chatCompletion({ messages: [], tools: [] }),
    ).rejects.toThrow(LlmError);
  }, 10_000);
});

/**
 * ============================================================================
 * THE SECOND MODEL — a real fake endpoint, one request per attempt
 * ============================================================================
 *
 * The point of the fallback is entirely in WHEN it fires. A provider's cheap
 * tier flaps (GLM-5.3-Flash went 503 -> 200 -> 500 -> 503 inside ten minutes
 * on 2026-09-02, which is a member reading "noget gik galt" each time), so a
 * 5xx must move to the other model. A 4xx must NOT: the same request earns the
 * same refusal from anything, and retrying spends another round trip and
 * another slice of the member's wait to arrive at it.
 *
 * Every assertion below counts the requests the fake server actually saw,
 * because "did not retry" and "retried and got the same answer" are
 * indistinguishable from the return value alone.
 */
describe("the LLM client — falling back to a second model", () => {
  function configure(fallback: string | null) {
    process.env.THETA_LLM_BASE_URL = endpoint;
    process.env.THETA_LLM_API_KEY = "sk-test-123";
    process.env.THETA_LLM_MODEL = "primary-model";
    if (fallback) process.env.THETA_LLM_FALLBACK_MODEL = fallback;
    resetConfig();
  }

  const ask = () =>
    currentLlmClient().chatCompletion({
      messages: [{ role: "user", content: "hej" }],
      tools: [],
    });

  it("moves to the fallback when the first model is not answering", async () => {
    configure("backup-model");
    const seen: string[] = [];
    respond = (req) => {
      const model = (req as { model: string }).model;
      seen.push(model);
      return model === "primary-model"
        ? { status: 503, body: { error: "Provider temporarily unavailable" } }
        : { status: 200, body: { choices: [{ message: { content: "svar fra backup" } }] } };
    };

    const result = await ask();
    expect(result.content).toBe("svar fra backup");
    expect(seen).toEqual(["primary-model", "backup-model"]);
  });

  it("does not touch the fallback when the first model answers", async () => {
    configure("backup-model");
    const seen: string[] = [];
    respond = (req) => {
      seen.push((req as { model: string }).model);
      return { status: 200, body: { choices: [{ message: { content: "fint" } }] } };
    };

    await ask();
    expect(seen).toEqual(["primary-model"]);
  });

  /** A 4xx is the request's problem and travels with it. */
  it("does not retry a refusal the second model would repeat", async () => {
    configure("backup-model");
    const seen: string[] = [];
    respond = (req) => {
      seen.push((req as { model: string }).model);
      return { status: 422, body: { error: "bad request" } };
    };

    await expect(ask()).rejects.toThrow(/422/);
    expect(seen).toEqual(["primary-model"]);
  });

  it("names BOTH models when neither answers", async () => {
    configure("backup-model");
    respond = () => ({ status: 503, body: { error: "down" } });

    await expect(ask()).rejects.toThrow(/primary-model.*backup-model/s);
  });

  it("behaves exactly as before when no fallback is configured", async () => {
    configure(null);
    const seen: string[] = [];
    respond = (req) => {
      seen.push((req as { model: string }).model);
      return { status: 503, body: { error: "down" } };
    };

    await expect(ask()).rejects.toThrow(/503/);
    expect(seen).toEqual(["primary-model"]);
  });

  /** A fallback that names the same model is not a fallback. */
  it("ignores a fallback identical to the primary", async () => {
    configure("primary-model");
    const seen: string[] = [];
    respond = (req) => {
      seen.push((req as { model: string }).model);
      return { status: 503, body: { error: "down" } };
    };

    await expect(ask()).rejects.toThrow(/503/);
    expect(seen).toEqual(["primary-model"]);
  });
});

/**
 * ============================================================================
 * A NETWORK ERROR — the same model again, a moment later
 * ============================================================================
 *
 * 2026-10-14: one SERVFAIL for api.berget.ai, and both models failed inside
 * 10 ms on the cached answer. Every model shares the host, so a network
 * error earns one more try on the SAME model before the fallback is asked.
 */
describe("the LLM client — a network error", () => {
  const delay = NETWORK_RETRY_DELAY_MS.value;
  beforeAll(() => {
    NETWORK_RETRY_DELAY_MS.value = 10;
  });
  afterAll(() => {
    NETWORK_RETRY_DELAY_MS.value = delay;
  });

  function configure(fallback: string | null, baseUrl = endpoint) {
    process.env.THETA_LLM_BASE_URL = baseUrl;
    process.env.THETA_LLM_API_KEY = "sk-test-123";
    process.env.THETA_LLM_MODEL = "primary-model";
    if (fallback) process.env.THETA_LLM_FALLBACK_MODEL = fallback;
    resetConfig();
  }

  const ask = () =>
    currentLlmClient().chatCompletion({ messages: [{ role: "user", content: "hej" }], tools: [] });

  it("tries the same model once more, and answers", async () => {
    configure("backup-model");
    const seen: string[] = [];
    respond = (req) => {
      seen.push((req as { model: string }).model);
      return seen.length === 1
        ? "hang up"
        : { status: 200, body: { choices: [{ message: { content: "anden gang" } }] } };
    };

    const result = await ask();
    expect(result.content).toBe("anden gang");
    expect(seen).toEqual(["primary-model", "primary-model"]);
  });

  it("moves to the fallback when the second try fails too", async () => {
    configure("backup-model");
    const seen: string[] = [];
    respond = (req) => {
      const model = (req as { model: string }).model;
      seen.push(model);
      return model === "primary-model"
        ? "hang up"
        : { status: 200, body: { choices: [{ message: { content: "svar fra backup" } }] } };
    };

    expect((await ask()).content).toBe("svar fra backup");
    expect(seen).toEqual(["primary-model", "primary-model", "backup-model"]);
  });

  it("does not try again on an HTTP error: that is the fallback's case", async () => {
    configure(null);
    const seen: string[] = [];
    respond = (req) => {
      seen.push((req as { model: string }).model);
      return { status: 503, body: { error: "down" } };
    };

    await expect(ask()).rejects.toThrow(/503/);
    expect(seen).toEqual(["primary-model"]);
  });

  it("says what failed, not only 'fetch failed'", async () => {
    // A port nothing listens on: the connect is refused on both tries.
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, "127.0.0.1", resolve));
    const port = (closed.address() as AddressInfo).port;
    await new Promise<void>((resolve) => closed.close(() => resolve()));
    configure(null, `http://127.0.0.1:${port}`);

    await expect(ask()).rejects.toThrow(/fetch failed \(ECONNREFUSED/);
  });
});
