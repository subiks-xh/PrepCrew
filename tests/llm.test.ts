import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { groqError, startGroqStub, type GroqStub } from "./helpers/groq-stub";
import { chat, chatJson, isGroqConfigured, pingGroq, resetGroqClient } from "@/lib/llm";
import { AppError } from "@/lib/errors";
import { resetConfigCache } from "@/lib/env";

let stub: GroqStub;

const savedEnv: Record<string, string | undefined> = {};

beforeAll(async () => {
  stub = await startGroqStub();
});

afterAll(async () => {
  await stub.close();
});

beforeEach(() => {
  for (const key of ["GROQ_API_KEY", "GROQ_BASE_URL", "GROQ_MODEL", "GROQ_FAST_MODEL", "LLM_MAX_RETRIES"]) {
    savedEnv[key] = process.env[key];
  }
  process.env.GROQ_API_KEY = "gsk_test_key";
  process.env.GROQ_BASE_URL = stub.url;
  // Retries are asserted separately; disabling them keeps error tests fast.
  process.env.LLM_MAX_RETRIES = "0";
  delete process.env.GROQ_MODEL;
  delete process.env.GROQ_FAST_MODEL;
  resetConfigCache();
  resetGroqClient();
  stub.requests.length = 0;
  stub.respond(() => "ok");
});

afterEach(() => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  resetConfigCache();
  resetGroqClient();
});

describe("chat (real groq-sdk against a local stub)", () => {
  it("sends the configured model, bearer auth and returns the assistant text", async () => {
    stub.respond(() => "Hello from the crew.");

    const out = await chat({
      messages: [{ role: "user", content: "hi" }],
      temperature: 0.3,
      maxTokens: 120,
    });

    expect(out).toBe("Hello from the crew.");
    expect(stub.requests).toHaveLength(1);

    const sent = stub.requests[0]!;
    expect(sent.model).toBe("llama-3.3-70b-versatile");
    expect(sent.authorization).toBe("Bearer gsk_test_key");
    expect(sent.temperature).toBe(0.3);
    expect(sent.max_completion_tokens).toBe(120);
    expect(sent.messages).toEqual([{ role: "user", content: "hi" }]);
    expect(sent.path).toBe("/openai/v1/chat/completions");
  });

  it("routes the fast tier to the cheap model", async () => {
    await chat({ messages: [{ role: "user", content: "hi" }], tier: "fast" });
    expect(stub.requests[0]!.model).toBe("llama-3.1-8b-instant");
  });

  it("honours GROQ_MODEL / GROQ_FAST_MODEL overrides", async () => {
    process.env.GROQ_MODEL = "openai/gpt-oss-120b";
    process.env.GROQ_FAST_MODEL = "openai/gpt-oss-20b";
    resetConfigCache();
    resetGroqClient();

    await chat({ messages: [{ role: "user", content: "a" }] });
    await chat({ messages: [{ role: "user", content: "b" }], tier: "fast" });

    expect(stub.requests.map((r) => r.model)).toEqual(["openai/gpt-oss-120b", "openai/gpt-oss-20b"]);
  });

  it("requests a JSON response format when asked", async () => {
    stub.respond(() => '{"ok":true}');
    await chat({ messages: [{ role: "user", content: "hi" }], json: true });
    expect(stub.requests[0]!.response_format).toEqual({ type: "json_object" });
  });

  it("throws an upstream error on an empty completion", async () => {
    stub.respond(() => "");
    await expect(chat({ messages: [{ role: "user", content: "hi" }] })).rejects.toMatchObject({
      status: 502,
      code: "upstream_error",
    });
  });
});

describe("chatJson", () => {
  it("parses a clean JSON object", async () => {
    stub.respond(() => '{"atsScore": 72}');
    await expect(chatJson<{ atsScore: number }>({ messages: [{ role: "user", content: "go" }] })).resolves.toEqual({
      atsScore: 72,
    });
  });

  it("recovers JSON wrapped in a markdown fence", async () => {
    stub.respond(() => '```json\n{"questions": [1, 2]}\n```');
    const out = await chatJson<{ questions: number[] }>({ messages: [{ role: "user", content: "go" }] });
    expect(out.questions).toEqual([1, 2]);
    expect(stub.requests).toHaveLength(1);
  });

  it("re-prompts once when the first response is unparseable, then succeeds", async () => {
    let call = 0;
    stub.respond(() => {
      call += 1;
      return call === 1 ? "Sure! Here you go: not json at all" : '{"recovered": true}';
    });

    const out = await chatJson<{ recovered: boolean }>({ messages: [{ role: "user", content: "go" }] });
    expect(out.recovered).toBe(true);
    expect(stub.requests).toHaveLength(2);
    // The retry must tell the model what went wrong.
    expect(stub.requests[1]!.messages.at(-1)!.content).toMatch(/ONLY the raw JSON object/i);
  });

  it("gives up with a bad_model_output AppError after exhausting attempts", async () => {
    stub.respond(() => "still not json");
    const err = await chatJson({ messages: [{ role: "user", content: "go" }] }).catch((e) => e);
    expect(err).toBeInstanceOf(AppError);
    expect(err.code).toBe("bad_model_output");
    expect(err.status).toBe(502);
  });
});

describe("error translation", () => {
  it("maps a Groq 429 to a rate_limited error", async () => {
    stub.respond(() => groqError(429, "Rate limit reached"));
    const err = await chat({ messages: [{ role: "user", content: "x" }] }).catch((e) => e);
    expect(err.status).toBe(429);
    expect(err.code).toBe("rate_limited");
  });

  it("maps a rejected key to a 503 with a clear message", async () => {
    stub.respond(() => groqError(401, "Invalid API key"));
    const err = await chat({ messages: [{ role: "user", content: "x" }] }).catch((e) => e);
    expect(err.status).toBe(503);
    expect(err.code).toBe("invalid_api_key");
  });

  it("maps an unavailable model to a 503 telling the operator what to do", async () => {
    stub.respond(() => groqError(404, "The model `x` does not exist"));
    const err = await chat({ messages: [{ role: "user", content: "x" }] }).catch((e) => e);
    expect(err.status).toBe(503);
    expect(err.code).toBe("model_unavailable");
  });

  it("maps a 5xx to an upstream error", async () => {
    stub.respond(() => groqError(503, "Overloaded"));
    const err = await chat({ messages: [{ role: "user", content: "x" }] }).catch((e) => e);
    expect(err.code).toBe("upstream_error");
  });

  it("retries transient failures up to LLM_MAX_RETRIES and succeeds", async () => {
    process.env.LLM_MAX_RETRIES = "2";
    resetConfigCache();
    resetGroqClient();

    let call = 0;
    stub.respond(() => {
      call += 1;
      return call < 3 ? groqError(503, "Overloaded") : "recovered";
    });

    await expect(chat({ messages: [{ role: "user", content: "x" }] })).resolves.toBe("recovered");
    expect(call).toBe(3);
  });

  it("reports an unreachable provider distinctly from a bad key", async () => {
    process.env.GROQ_BASE_URL = "http://127.0.0.1:1"; // nothing listening
    resetConfigCache();
    resetGroqClient();

    const err = await chat({ messages: [{ role: "user", content: "x" }] }).catch((e) => e);
    expect(err.status).toBe(502);
    expect(err.code).toBe("upstream_unreachable");
    expect(err.message).toMatch(/Could not reach the AI provider/);
  });

  it("refuses to call anything when no key is configured", async () => {
    delete process.env.GROQ_API_KEY;
    resetConfigCache();
    resetGroqClient();

    expect(isGroqConfigured()).toBe(false);
    const err = await chat({ messages: [{ role: "user", content: "x" }] }).catch((e) => e);
    expect(err.status).toBe(503);
    expect(err.message).toMatch(/GROQ_API_KEY/);
    expect(stub.requests).toHaveLength(0);
  });
});

describe("pingGroq", () => {
  it("reports ok when the provider answers", async () => {
    stub.respond(() => "pong");
    await expect(pingGroq()).resolves.toMatchObject({ ok: true, model: "llama-3.3-70b-versatile" });
  });

  it("reports not-configured without making a request", async () => {
    delete process.env.GROQ_API_KEY;
    resetConfigCache();
    resetGroqClient();
    const result = await pingGroq();
    expect(result.ok).toBe(false);
    expect(result.detail).toMatch(/GROQ_API_KEY/);
    expect(stub.requests).toHaveLength(0);
  });

  it("surfaces the provider failure as a detail rather than throwing", async () => {
    stub.respond(() => groqError(401, "nope"));
    const result = await pingGroq();
    expect(result.ok).toBe(false);
    expect(result.detail).toBeTruthy();
  });
});
