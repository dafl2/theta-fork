import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { config, resetConfig } from "../src/config.ts";
import {
  currentTranscriptionClient,
  parseTranscript,
  TranscriptionError,
} from "../src/modules/feedback/transcription.ts";

/**
 * ============================================================================
 * THE TRANSCRIPTION CLIENT — syv.ai's multipart request out, `text` in
 * ============================================================================
 *
 * A real HTTP server, not a mocked `fetch` — same reasoning as
 * `test/llm-client.test.ts`: this is a thin wire adapter, and the wire shape
 * is the thing worth proving. The route tests in `api-v1-admin.test.ts` stub
 * the client, so nothing else ever sees the real shape.
 */

let fake: Server;
let endpoint: string;
let received: {
  path: string;
  headers: Record<string, string>;
  fields: Record<string, string>;
  file: { name: string; size: number } | null;
} | null = null;
let respond: () => { status: number; body: unknown } = () => ({
  status: 200,
  body: { text: " Hej med dig. " },
});

beforeAll(async () => {
  fake = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", async () => {
      // Let the platform's own multipart parser read what the client sent.
      const form = await new Request("http://fake", {
        method: "POST",
        headers: { "content-type": req.headers["content-type"] ?? "" },
        body: Buffer.concat(chunks),
      }).formData();
      const fields: Record<string, string> = {};
      let file: { name: string; size: number } | null = null;
      for (const [key, value] of form) {
        if (typeof value === "string") fields[key] = value;
        else file = { name: value.name, size: value.size };
      }
      received = { path: req.url ?? "", headers: req.headers as Record<string, string>, fields, file };
      const answer = respond();
      res.writeHead(answer.status, { "content-type": "application/json" });
      res.end(JSON.stringify(answer.body));
    });
  });
  await new Promise<void>((resolve) => fake.listen(0, "127.0.0.1", resolve));
  endpoint = `http://127.0.0.1:${(fake.address() as AddressInfo).port}/v1`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => fake.close(() => resolve()));
});

afterEach(() => {
  for (const key of [
    "THETA_SYV_API_KEY",
    "THETA_SYV_API_URL",
    "THETA_TRANSCRIPTION_MODEL",
    "THETA_TRANSCRIPTION_VOCAB",
  ]) {
    delete process.env[key];
  }
  resetConfig();
  received = null;
  respond = () => ({ status: 200, body: { text: " Hej med dig. " } });
});

function configure(): void {
  process.env.THETA_SYV_API_KEY = "hv_test_123";
  process.env.THETA_SYV_API_URL = `${endpoint}/`;
  resetConfig();
}

describe("the transcription client", () => {
  it("is unconfigured, and says so, without an API key", async () => {
    resetConfig();
    expect(config().transcription).toBeNull();
    const client = currentTranscriptionClient();
    expect(client.configured).toBe(false);
    await expect(client.transcribe(Buffer.from("x"))).rejects.toThrow(TranscriptionError);
  });

  it("posts the audio, model, language and vocab with the bearer key", async () => {
    configure();
    const client = currentTranscriptionClient();
    expect(client.configured).toBe(true);

    const text = await client.transcribe(Buffer.from("RIFF....WAVE"));

    expect(text).toBe("Hej med dig.");
    expect(received?.path).toBe("/v1/audio/transcriptions");
    expect(received?.headers.authorization).toBe("Bearer hv_test_123");
    expect(received?.file).toEqual({ name: "memo.wav", size: 12 });
    expect(received?.fields).toEqual({
      model: "syv-transcribe",
      language: "da",
      response_format: "json",
      vocab: "Theta, Os & Data, MitID, Admin, Gruppeadmin",
    });
  });

  it("falls back to the default URL and model when they are set blank", () => {
    process.env.THETA_SYV_API_KEY = "hv_test_123";
    process.env.THETA_SYV_API_URL = " ";
    process.env.THETA_TRANSCRIPTION_MODEL = "";
    resetConfig();
    expect(config().transcription).toMatchObject({
      baseUrl: "https://platform.syv.ai/v1",
      model: "syv-transcribe",
    });
  });

  it("uses the configured model and vocab, and leaves an empty vocab out", async () => {
    configure();
    process.env.THETA_TRANSCRIPTION_MODEL = "syvai/hviske-v6";
    process.env.THETA_TRANSCRIPTION_VOCAB = "";
    resetConfig();

    await currentTranscriptionClient().transcribe(Buffer.from("x"));

    expect(received?.fields.model).toBe("syvai/hviske-v6");
    expect(received?.fields).not.toHaveProperty("vocab");
  });

  it.each([401, 429, 500])("throws TranscriptionError on HTTP %i", async (status) => {
    configure();
    respond = () => ({ status, body: { error: { message: "nope" } } });
    await expect(currentTranscriptionClient().transcribe(Buffer.from("x"))).rejects.toThrow(
      `Transcription service returned ${status}: {"error":{"message":"nope"}}`,
    );
  });
});

/**
 * Silence comes back as an empty `text`, and a body without one is what an
 * unexpected answer looks like; both have to produce a string rather than a
 * throw, because the route's 502 arms are for the transport and not for the
 * parser.
 */
describe("parseTranscript", () => {
  it("trims the text", () => {
    expect(parseTranscript({ text: "  hej med dig " })).toBe("hej med dig");
  });

  it("is empty for a body with no string text", () => {
    expect(parseTranscript({})).toBe("");
    expect(parseTranscript({ text: 42 })).toBe("");
    expect(parseTranscript(null)).toBe("");
  });
});
