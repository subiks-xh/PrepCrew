import { describe, expect, it, beforeAll, vi, beforeEach } from "vitest";
import request from "supertest";
import express from "express";

import { createApp } from "../src/index.js";
import { signAccessToken } from "../src/lib/auth.js";
import { createDouble } from "./store.double.js";
import { grade, normaliseAnswer } from "../src/lib/grading.js";

/**
 * The queue is stubbed — these tests cover the HTTP contract, not BullMQ.
 *
 * The database is *not* mocked at module level. `bindPrisma` exists precisely so
 * a double can be injected the same way boot injects the real client, which
 * keeps routes, validation, auth and error handling on their real code paths.
 */
vi.mock("../src/queue/index.js", () => {
  const enqueued: Array<{ kind: string; data: unknown }> = [];
  return {
    QUEUE_NAME: "test",
    __enqueued: enqueued,
    getQueue: () => ({
      add: async (kind: string, data: unknown) => {
        enqueued.push({ kind, data });
      },
    }),
    getRedisConnection: () => ({}),
    startWorker: () => ({ close: async () => undefined }),
    closeQueue: async () => undefined,
  };
});

let app: express.Express;
let token: string;
const userId = "u_1";

let enqueued: Array<{ kind: string }> = [];

/** Resolved inside beforeAll: the mocked module namespace is only stable by then. */
async function bindQueueSpy() {
  const mod = (await import("../src/queue/index.js")) as unknown as { __enqueued: Array<{ kind: string }> };
  enqueued = mod.__enqueued;
}
function queueSpy() {
  return enqueued;
}

beforeAll(async () => {
  await bindQueueSpy();
  const { bindPrisma } = await import("../src/db/store.js");
  bindPrisma(createDouble().prismaDouble as never);
  app = createApp();
});

beforeEach(() => {
  queueSpy().length = 0;
  token = signAccessToken({ sub: userId, email: "a@b.dev" });
});

describe("auth", () => {
  it("registers a user and issues both tokens", async () => {
    const res = await request(app)
      .post("/api/v1/auth/register")
      .send({ name: "Ana", email: "ana@prepcrew.dev", password: "correcthorse", targetCompanies: ["Acme"] });
    expect(res.status).toBe(201);
    expect(res.body.accessToken).toBeTruthy();
    expect(res.body.refreshToken).toBeTruthy();
    expect(res.body.user.email).toBe("ana@prepcrew.dev");
    expect(res.body.user.passwordHash).toBeUndefined();
  });

  it("rejects a short password", async () => {
    const res = await request(app)
      .post("/api/v1/auth/register")
      .send({ name: "Ana", email: "x@prepcrew.dev", password: "short" });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("validation_error");
    expect(res.body.error.details).toBeTruthy();
  });

  it("refuses a duplicate email", async () => {
    const body = { name: "Ana", email: "dup@prepcrew.dev", password: "correcthorse" };
    await request(app).post("/api/v1/auth/register").send(body);
    const res = await request(app).post("/api/v1/auth/register").send(body);
    expect(res.status).toBe(409);
  });

  it("does not leak which emails exist on login", async () => {
    const a = await request(app).post("/api/v1/auth/login").send({ email: "nobody@prepcrew.dev", password: "correcthorse" });
    const b = await request(app).post("/api/v1/auth/login").send({ email: "ana@prepcrew.dev", password: "wrongpassword" });
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(a.body.error.message).toBe(b.body.error.message);
  });

  it("requires a bearer token on protected routes", async () => {
    const res = await request(app).get("/api/v1/auth/me");
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("unauthorised");
  });
});

describe("error shape", () => {
  it("uses one envelope for 404", async () => {
    const res = await request(app).get("/api/v1/does-not-exist");
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: { message: "Not found", code: "not_found" } });
  });

  it("rejects malformed JSON with a clear code", async () => {
    const res = await request(app)
      .post("/api/v1/auth/login")
      .set("content-type", "application/json")
      .send("{not json");
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("invalid_json");
  });

  it("propagates a request id", async () => {
    const res = await request(app).get("/api/v1/health").set("x-request-id", "trace-abc");
    expect(res.headers["x-request-id"]).toBe("trace-abc");
  });
});

describe("agent endpoints are async", () => {
  it("enqueues a drill instead of blocking", async () => {
    const res = await request(app).post("/api/v1/drill").set("authorization", `Bearer ${token}`).send({ count: 3 });
    expect(res.status).toBe(202);
    expect(res.body.kind).toBe("drill");
    expect(res.body.jobId).toBeTruthy();
    expect(res.body.pollUrl).toContain(res.body.jobId);
    expect(queueSpy()).toHaveLength(1);
    expect(queueSpy()[0]?.kind).toBe("drill");
  });

  it("refuses a drill with an out-of-range count", async () => {
    const res = await request(app).post("/api/v1/drill").set("authorization", `Bearer ${token}`).send({ count: 999 });
    expect(res.status).toBe(400);
  });

  it("enqueues an interview start and records the session", async () => {
    const res = await request(app)
      .post("/api/v1/interview/start")
      .set("authorization", `Bearer ${token}`)
      .send({ targetCompany: "Acme", interviewType: "technical" });
    expect(res.status).toBe(202);
    expect(res.body.sessionId).toBeTruthy();
  });

  it("requires either resume text or a PDF", async () => {
    const res = await request(app)
      .post("/api/v1/resume/review")
      .set("authorization", `Bearer ${token}`)
      .send({ targetCompany: "Acme" });
    expect(res.status).toBe(400);
  });

  it("rejects a non-PDF upload before storing anything", async () => {
    const res = await request(app)
      .post("/api/v1/resume/review")
      .set("authorization", `Bearer ${token}`)
      .send({ targetCompany: "Acme", resumePdf: Buffer.from("x".repeat(400) + " not a pdf").toString("base64") });
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/not a PDF/);
  });

  it("returns 404 for a job that is not yours or does not exist", async () => {
    const res = await request(app).get("/api/v1/jobs/nope").set("authorization", `Bearer ${token}`);
    expect(res.status).toBe(404);
  });
});

describe("health", () => {
  it("reports configuration issues instead of a bare 200", async () => {
    const res = await request(app).get("/api/v1/health");
    expect(res.status).toBe(200);
    expect(res.body.issues.length).toBeGreaterThan(0);
    expect(res.body.llmMode).toBe("mock");
  });
});

describe("grading is server-side", () => {
  it("compares by option letter across formats", () => {
    expect(normaliseAnswer("B. dynamic programming")).toBe("B");
    expect(normaliseAnswer("b")).toBe("B");
    expect(grade(["B", "A"], ["B. dynamic programming", "A"]).correct).toBe(2);
  });

  it("does not credit an answer the client merely claims is right", () => {
    const result = grade(["0", "1"], ["1", "0"]);
    expect(result.correct).toBe(0);
    expect(result.score).toBe(0);
  });
});
