import { config } from "../../config.ts";

/**
 * The group-bot LLM endpoint — one fixed, platform-wide, self-hosted model
 * behind an OpenAI-compatible `/chat/completions` endpoint (`config().llm`).
 * Same shape as `modules/feedback/transcription.ts`'s client:
 * `configured` lets a caller check before trying, every failure (network,
 * non-2xx, unparseable body, malformed tool-call JSON) becomes a typed
 * `LlmError` rather than throwing raw, and a test stub replaces the whole
 * client rather than mocking `fetch`.
 *
 * A bot reply is a background job (pg-boss), not a request a member is
 * blocking on — `THETA_LLM_TIMEOUT_MS` (default 30s) is generous by design,
 * and the job's own catch turns an `LlmError` into the visible "noget gik
 * galt" fallback reply rather than propagating it.
 */

export class LlmError extends Error {
  /**
   * The HTTP status, when the failure WAS an HTTP response. Absent for a
   * network error, a timeout or an unparseable body.
   *
   * It exists so the fallback can tell apart the two kinds of failure. A 503
   * says "this model is not answering", which another model may well survive.
   * A 422 says "this request is wrong", which the same request will earn again
   * from anything — retrying it costs a second round trip and the member's
   * time to arrive at the identical answer.
   */
  readonly status: number | undefined;

  /**
   * The request never got an answer: DNS, connect, TLS or a dropped socket —
   * not a timeout, which already spent the whole budget waiting.
   */
  readonly network: boolean;

  constructor(message: string, status?: number, network = false) {
    super(message);
    this.status = status;
    this.network = network;
  }
}

/**
 * A NETWORK ERROR IS TRIED AGAIN ON THE SAME MODEL, ONCE, after this pause.
 * On 2026-10-14 CoreDNS answered SERVFAIL for api.berget.ai once; the fallback
 * asked 10 ms later, got the cached SERVFAIL, and a member read "noget gik
 * galt". Every model sits behind the same host, so another model does not
 * help with that; a second later does. Exported for the tests.
 */
export const NETWORK_RETRY_DELAY_MS = { value: 1000 };

/**
 * `fetch failed` says nothing; its cause does — `ENOTFOUND api.berget.ai`,
 * `ECONNRESET`, `UND_ERR_SOCKET`. Without it, the 2026-10-14 failure took
 * CoreDNS's logs to explain.
 */
function describeFetchError(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  const cause = err.cause as { code?: unknown; hostname?: unknown; message?: unknown } | undefined;
  if (!cause) return err.message;
  const parts = [cause.code, cause.hostname].filter((p): p is string => typeof p === "string" && p !== "");
  const detail = parts.length > 0 ? parts.join(" ") : typeof cause.message === "string" ? cause.message : "";
  return detail ? `${err.message} (${detail})` : err.message;
}

/** A timeout or an abort is not a network error: the request had its full budget. */
function isNetworkError(err: unknown): boolean {
  return err instanceof Error && err.name !== "TimeoutError" && err.name !== "AbortError";
}

/**
 * Is this worth asking a DIFFERENT model? A transport failure or a 5xx is the
 * endpoint's problem; anything else the request carries with it.
 */
function worthRetryingOnAnotherModel(err: LlmError): boolean {
  return err.status === undefined || err.status >= 500;
}

/** One turn. `content` and `toolCalls` are mutually informative, not exclusive — a model may narrate AND call a tool in the same turn. */
export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  /** Only ever set on an `assistant` message. */
  toolCalls?: ToolCall[];
  /** Only ever set on a `tool` message — which call this is the result of. */
  toolCallId?: string;
}

export interface ToolCall {
  id: string;
  name: string;
  /** Raw JSON, unparsed — `loop.ts` parses it against the tool's own schema, not this client. */
  arguments: string;
}

/** One tool's shape, as the endpoint's `tools` array wants it (OpenAI's function-calling convention). */
export interface ToolSchema {
  name: string;
  description: string;
  /** A JSON Schema object — `{type: "object", properties: {...}, required: [...]}`. */
  parameters: Record<string, unknown>;
}

export interface ChatCompletionResult {
  content: string | null;
  toolCalls: ToolCall[];
}

export interface LlmClient {
  readonly configured: boolean;
  chatCompletion(input: { messages: ChatMessage[]; tools: ToolSchema[] }): Promise<ChatCompletionResult>;
}

const UNCONFIGURED: LlmClient = {
  configured: false,
  chatCompletion() {
    return Promise.reject(new LlmError("Botten er ikke konfigureret"));
  },
};

/** `ChatMessage` -> the wire shape a `/chat/completions` endpoint expects. */
function toWireMessage(m: ChatMessage): Record<string, unknown> {
  return {
    role: m.role,
    content: m.content,
    ...(m.toolCalls && m.toolCalls.length > 0
      ? {
          tool_calls: m.toolCalls.map((c) => ({
            id: c.id,
            type: "function",
            function: { name: c.name, arguments: c.arguments },
          })),
        }
      : {}),
    ...(m.toolCallId ? { tool_call_id: m.toolCallId } : {}),
  };
}

function toWireTool(t: ToolSchema): Record<string, unknown> {
  return {
    type: "function",
    function: { name: t.name, description: t.description, parameters: t.parameters },
  };
}

interface WireToolCall {
  id: string;
  function: { name: string; arguments: string };
}

interface WireResponse {
  choices?: Array<{
    message?: { content?: string | null; tool_calls?: WireToolCall[] };
  }>;
}

function isWireToolCall(v: unknown): v is WireToolCall {
  if (typeof v !== "object" || v === null) return false;
  const c = v as Record<string, unknown>;
  const fn = c.function as Record<string, unknown> | undefined;
  return typeof c.id === "string" && typeof fn?.name === "string" && typeof fn.arguments === "string";
}

function parseResponse(body: unknown): ChatCompletionResult {
  const choice = (body as WireResponse)?.choices?.[0]?.message;
  if (!choice) throw new LlmError("Chat completion response had no choices[0].message");

  const toolCalls = (choice.tool_calls ?? []).filter(isWireToolCall).map((c) => ({
    id: c.id,
    name: c.function.name,
    arguments: c.function.arguments,
  }));

  return { content: choice.content ?? null, toolCalls };
}

function llmClient(): LlmClient {
  const llm = config().llm;
  if (!llm) return UNCONFIGURED;

  /** One attempt against one named model. Every failure leaves here as an `LlmError`. */
  async function attempt(
    model: string,
    messages: ChatMessage[],
    tools: ToolSchema[],
  ): Promise<ChatCompletionResult> {
    let response: Response;
    try {
      response = await fetch(`${llm!.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${llm!.apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages: messages.map(toWireMessage),
          ...(tools.length > 0 ? { tools: tools.map(toWireTool) } : {}),
        }),
        signal: AbortSignal.timeout(llm!.timeoutMs),
      });
    } catch (err) {
      throw new LlmError(describeFetchError(err), undefined, isNetworkError(err));
    }

    if (!response.ok) {
      throw new LlmError(`LLM endpoint returned ${response.status}`, response.status);
    }

    try {
      return parseResponse(await response.json());
    } catch (err) {
      if (err instanceof LlmError) throw err;
      throw new LlmError(
        `Invalid chat completion response: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  return {
    configured: true,
    async chatCompletion({ messages, tools }) {
      try {
        try {
          return await attempt(llm.model, messages, tools);
        } catch (err) {
          if (!(err instanceof LlmError) || !err.network) throw err;
          console.error(`[theta-bot] ${llm.model} failed (${err.message}); trying again in a moment`);
          await new Promise((resolve) => setTimeout(resolve, NETWORK_RETRY_DELAY_MS.value));
          return await attempt(llm.model, messages, tools);
        }
      } catch (err) {
        if (!(err instanceof LlmError)) throw err;

        // NO FALLBACK CONFIGURED, OR NOT THE KIND OF FAILURE ANOTHER MODEL
        // SURVIVES. Re-throwing here rather than trying anyway is the whole
        // reason `LlmError` carries a status: a 422 earns the same 422 from
        // the second model, having spent another round trip and another slice
        // of the member's wait to find out.
        if (!llm.fallbackModel || !worthRetryingOnAnotherModel(err)) throw err;

        // ONE retry, never a loop. The fallback exists for a model that is
        // down, and a second model that is also down is an outage, not
        // something to keep paying round trips to discover.
        console.error(
          `[theta-bot] ${llm.model} failed (${err.message}); retrying on ${llm.fallbackModel}`,
        );
        try {
          return await attempt(llm.fallbackModel, messages, tools);
        } catch (fallbackErr) {
          if (!(fallbackErr instanceof LlmError)) throw fallbackErr;
          // Both names in the message, because "returned 503" without them
          // sends whoever reads the trace to the wrong model's status page.
          throw new LlmError(
            `${llm.model}: ${err.message}; ${llm.fallbackModel}: ${fallbackErr.message}`,
            fallbackErr.status,
          );
        }
      }
    },
  };
}

/* ------------------------------------------------------------------ tests */

let override: LlmClient | null = null;

/** Install a stub. Tests only. */
export function setLlmClient(client: LlmClient | null): void {
  override = client;
}

export function currentLlmClient(): LlmClient {
  return override ?? llmClient();
}
