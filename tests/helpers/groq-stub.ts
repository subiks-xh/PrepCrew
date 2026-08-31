/**
 * A local stand-in for the Groq chat-completions endpoint.
 *
 * Tests point `GROQ_BASE_URL` at this server, so the real `groq-sdk` client —
 * auth header, request body, response parsing, error mapping — is exercised
 * end to end. Only the model itself is faked.
 */

import { createServer, type Server } from "node:http";
import { AddressInfo } from "node:net";

export interface StubRequest {
  model: string;
  messages: Array<{ role: string; content: string }>;
  temperature?: number;
  max_completion_tokens?: number;
  response_format?: { type?: string };
  authorization: string | null;
  path: string;
}

export type StubResponder = (req: StubRequest) =>
  | string
  | { status: number; body: unknown }
  | Promise<string | { status: number; body: unknown }>;

export interface GroqStub {
  /** Root URL to assign to GROQ_BASE_URL (the SDK appends /openai/v1 itself). */
  url: string;
  requests: StubRequest[];
  /** Replace the responder mid-test (e.g. to fail the second call). */
  respond: (next: StubResponder) => void;
  close: () => Promise<void>;
}

function completionPayload(content: string, model: string) {
  return {
    id: "chatcmpl-stub",
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [
      {
        index: 0,
        message: { role: "assistant", content },
        logprobs: null,
        finish_reason: "stop",
      },
    ],
    usage: { prompt_tokens: 42, completion_tokens: 17, total_tokens: 59 },
  };
}

export async function startGroqStub(initial: StubResponder = () => "ok"): Promise<GroqStub> {
  let responder = initial;
  const requests: StubRequest[] = [];

  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", async () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      let parsed: Record<string, unknown> = {};
      try {
        parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      } catch {
        /* leave empty */
      }

      const recorded: StubRequest = {
        model: String(parsed.model ?? ""),
        messages: (parsed.messages as StubRequest["messages"]) ?? [],
        temperature: parsed.temperature as number | undefined,
        max_completion_tokens: parsed.max_completion_tokens as number | undefined,
        response_format: parsed.response_format as StubRequest["response_format"],
        authorization: (req.headers.authorization as string) ?? null,
        path: req.url ?? "",
      };
      requests.push(recorded);

      try {
        const result = await responder(recorded);

        if (typeof result === "string") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify(completionPayload(result, recorded.model)));
          return;
        }

        res.writeHead(result.status, { "content-type": "application/json" });
        res.end(JSON.stringify(result.body));
      } catch (err) {
        res.writeHead(500, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: err instanceof Error ? err.message : "stub failure" } }));
      }
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    respond: (next) => {
      responder = next;
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}

/** An OpenAI-shaped error body, as Groq returns one. */
export function groqError(status: number, message: string) {
  return { status, body: { error: { message, type: "invalid_request_error", code: String(status) } } };
}
