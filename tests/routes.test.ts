/**
 * End-to-end tests through the actual Next.js route handlers.
 *
 * Only `next/headers` is mocked (it needs a real request context); everything
 * else — validation, auth, rate limiting, agents, the Groq SDK and the store —
 * is the shipped code.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { createHarness, groqError, type Harness } from "./helpers/harness";

// Mutable cookie jar shared with the mocked next/headers.
const jar = vi.hoisted(() => ({ value: new Map<string, string>() }));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.value.has(name) ? { name, value: jar.value.get(name) } : undefined),
    set: (name: string, value: string) => jar.value.set(name, value),
    getAll: () => [...jar.value].map(([name, value]) => ({ name, value })),
  }),
}));

const { POST: signup } = await import("@/app/api/auth/signup/route");
const { GET: me } = await import("@/app/api/auth/me/route");
const { POST: logout } = await import("@/app/api/auth/logout/route");
const { GET: health } = await import("@/app/api/health/route");
const { GET: dashboard } = await import("@/app/api/dashboard/route");
const { POST: drill } = await import("@/app/api/agent/drill/route");
const { POST: drillSubmit } = await import("@/app/api/agent/drill/submit/route");
const { POST: diagnostician } = await import("@/app/api/agent/diagnostician/route");
const { POST: interviewStart, PUT: interviewContinue, GET: interviewList } = await import(
  "@/app/api/agent/interview/route"
);
const { POST: resumeReview, GET: resumeList } = await import("@/app/api/agent/resume/route");

let h: Harness;

const req = (path: string, body?: unknown, method = "POST") =>
  new NextRequest(new URL(path, "http://localhost:3000"), {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    headers: body === undefined ? {} : { "content-type": "application/json" },
  });

/**
 * Apply a response's Set-Cookie headers to the jar the way a browser would,
 * including deleting cookies the server expires.
 */
function captureCookie(res: Response) {
  for (const raw of res.headers.getSetCookie?.() ?? []) {
    const [pair, ...attrs] = raw.split(";");
    const idx = pair!.indexOf("=");
    const name = pair!.slice(0, idx).trim();
    const value = pair!.slice(idx + 1).trim();
    const expired = attrs.some((a) => /^(max-age=0|expires=Thu, 01 Jan 1970)/i.test(a.trim()));

    if (expired || value === "") jar.value.delete(name);
    else jar.value.set(name, value);
  }
}

async function signIn() {
  const res = await signup(req("/api/auth/signup", { name: "Arjun", email: "arjun@example.com", targetCompanies: ["Zoho"] }));
  captureCookie(res);
  return (await res.json()) as { user: { id: number } };
}

const questionsPayload = () =>
  JSON.stringify({
    questions: [
      {
        question: "Time complexity of 0/1 knapsack brute force?",
        options: ["A. O(2^n)", "B. O(n^2)", "C. O(n)", "D. O(log n)"],
        correct: "A. O(2^n)",
        explanation: "Every subset is enumerated.",
        topic: "Dynamic Programming",
        subtopic: "Knapsack",
        difficulty: "easy",
      },
      {
        question: "Which structure memoizes overlapping subproblems?",
        options: ["A. Stack", "B. DP table", "C. Queue", "D. Heap"],
        correct: "B. DP table",
        explanation: "The DP table caches subproblem results.",
        topic: "Dynamic Programming",
        subtopic: "Memoization",
        difficulty: "easy",
      },
    ],
  });

beforeEach(async () => {
  jar.value.clear();
  h = await createHarness();
});

afterEach(async () => {
  jar.value.clear();
  await h.teardown();
});

describe("GET /api/health", () => {
  it("reports the store and the Groq configuration", async () => {
    const res = await health(req("/api/health", undefined, "GET"));
    expect(res.status).toBe(200);

    const body = (await res.json()) as Record<string, unknown>;
    expect(body.status).toBe("ok");
    expect(body.store).toMatchObject({ kind: "file", connected: true });
    expect(body.llm).toMatchObject({ provider: "groq", configured: true, model: "llama-3.3-70b-versatile" });
  });

  it("pings the provider only when ?deep=1", async () => {
    await health(req("/api/health", undefined, "GET"));
    expect(h.stub.requests).toHaveLength(0);

    const res = await health(req("/api/health?deep=1", undefined, "GET"));
    const body = (await res.json()) as { llm: { ok: boolean } };
    expect(body.llm.ok).toBe(true);
    expect(h.stub.requests).toHaveLength(1);
  });

  it("warns when the API key is missing", async () => {
    delete process.env.GROQ_API_KEY;
    const { resetConfigCache } = await import("@/lib/env");
    const { resetGroqClient } = await import("@/lib/llm");
    resetConfigCache();
    resetGroqClient();

    const body = (await (await health(req("/api/health", undefined, "GET"))).json()) as {
      issues: string[];
      llm: { configured: boolean };
    };
    expect(body.llm.configured).toBe(false);
    expect(body.issues.some((i) => i.includes("GROQ_API_KEY"))).toBe(true);
  });
});

describe("auth", () => {
  it("signs a student up and issues a session cookie", async () => {
    const res = await signup(
      req("/api/auth/signup", { name: "Arjun", email: "Arjun@Example.com", targetCompanies: ["Zoho", "TCS"] })
    );
    expect(res.status).toBe(200);

    const body = (await res.json()) as { user: Record<string, unknown> };
    expect(body.user).toMatchObject({ name: "Arjun", email: "arjun@example.com" });
    expect(body.user.targetCompanies).toEqual(["Zoho", "TCS"]);

    const cookie = res.headers.getSetCookie()[0]!;
    expect(cookie).toContain("prepcrew_session=");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=lax");
  });

  it("rejects an invalid signup payload with a 400", async () => {
    const res = await signup(req("/api/auth/signup", { name: "A", email: "not-an-email" }));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: string; details: unknown[] } };
    expect(body.error.code).toBe("validation_error");
    expect(body.error.details.length).toBeGreaterThan(0);
  });

  it("rejects a malformed JSON body", async () => {
    const res = await signup(
      new NextRequest(new URL("/api/auth/signup", "http://localhost:3000"), { method: "POST", body: "{not json" })
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("invalid_json");
  });

  it("returns the signed-in user from /me and null otherwise", async () => {
    expect(((await (await me(req("/api/auth/me", undefined, "GET"))).json()) as { user: unknown }).user).toBeNull();

    await signIn();
    const body = (await (await me(req("/api/auth/me", undefined, "GET"))).json()) as { user: { name: string } };
    expect(body.user.name).toBe("Arjun");
  });

  it("clears the session on logout", async () => {
    await signIn();
    const res = await logout(req("/api/auth/logout"));
    expect(res.status).toBe(200);
    expect(res.headers.getSetCookie()[0]).toContain("Max-Age=0");
    captureCookie(res);

    expect(((await (await me(req("/api/auth/me", undefined, "GET"))).json()) as { user: unknown }).user).toBeNull();
  });

  it("401s every agent endpoint without a session", async () => {
    const calls = [
      dashboard(req("/api/dashboard", undefined, "GET")),
      drill(req("/api/agent/drill", { count: 3 })),
      diagnostician(req("/api/agent/diagnostician", { sessionId: 1 })),
      interviewStart(req("/api/agent/interview", { targetCompany: "Zoho" })),
      resumeReview(req("/api/agent/resume", { targetCompany: "Zoho", resumeText: "x".repeat(200) })),
      resumeList(req("/api/agent/resume", undefined, "GET")),
      interviewList(req("/api/agent/interview", undefined, "GET")),
    ];

    const results = await Promise.all(calls);
    for (const res of results) expect(res.status).toBe(401);
  });
});

describe("the full student journey", () => {
  it("drill → submit → diagnose → dashboard, with the crew sharing memory", async () => {
    await signIn();

    // --- Drill Sergeant -----------------------------------------------------
    h.stub.respond(() => questionsPayload());
    const drillRes = await drill(req("/api/agent/drill", { count: 2 }));
    expect(drillRes.status).toBe(201);

    const drillBody = (await drillRes.json()) as {
      sessionId: number;
      questions: Array<{ correct: string }>;
      topic: string;
      message: string;
    };
    expect(drillBody.questions).toHaveLength(2);
    expect(drillBody.topic).toBe("Data Structures & Algorithms");
    expect(drillBody.message).toMatch(/Drill Sergeant/);

    // --- Grading ------------------------------------------------------------
    // One right, one wrong. Note the client only sends option letters.
    const submitRes = await drillSubmit(
      req("/api/agent/drill/submit", {
        sessionId: drillBody.sessionId,
        answers: ["A", "A. Stack"],
      })
    );
    expect(submitRes.status).toBe(200);

    const graded = (await submitRes.json()) as { score: number; correct: number; total: number; results: unknown[] };
    expect(graded).toMatchObject({ correct: 1, total: 2, score: 0.5 });

    // --- Diagnostician ------------------------------------------------------
    h.stub.respond(() => "### Key Weaknesses\nMemoization.\n\n### What Is Improving\nKnapsack.\n\n### Recommended Focus\nDrill memoization.");
    const diagRes = await diagnostician(req("/api/agent/diagnostician", { sessionId: drillBody.sessionId }));
    expect(diagRes.status).toBe(200);

    const diag = (await diagRes.json()) as {
      diagnosis: string;
      session: { total: number; correct: number; missedSubtopics: string[] };
      topWeakAreas: Array<{ subtopic: string; weaknessScore: number }>;
    };
    expect(diag.diagnosis).toContain("Key Weaknesses");
    expect(diag.session).toMatchObject({ total: 2, correct: 1 });
    expect(diag.session.missedSubtopics).toEqual(["Memoization"]);
    // Memoization was missed, so it must now be the weakest tracked area.
    expect(diag.topWeakAreas[0]!.subtopic).toBe("Memoization");

    // --- Dashboard ----------------------------------------------------------
    const dashRes = await dashboard(req("/api/dashboard", undefined, "GET"));
    expect(dashRes.status).toBe(200);

    const dash = (await dashRes.json()) as {
      stats: Record<string, unknown>;
      scoreTrend: Array<{ score: number }>;
      radarData: Array<{ fullTopic: string }>;
      recentActivity: Array<{ activityType: string }>;
    };
    expect(dash.stats).toMatchObject({
      totalQuizzes: 1,
      completedQuizzes: 1,
      avgQuizScore: 50,
      weakAreasCount: 2,
      topWeakArea: "Memoization",
      streakDays: 1,
    });
    expect(dash.scoreTrend).toEqual([{ session: 1, score: 50, topic: "Data Structures & Algorithms", date: expect.any(String) }]);
    expect(dash.radarData.map((r) => r.fullTopic)).toEqual(["Memoization", "Knapsack"]);
    expect(dash.recentActivity.map((a) => a.activityType)).toEqual([
      "diagnostician_analysis",
      "drill_completed",
      "drill_generated",
    ]);

    // --- The next drill must auto-target the weakness the Diagnostician found
    h.stub.respond(() => questionsPayload());
    const autoRes = await drill(req("/api/agent/drill", {}));
    const auto = (await autoRes.json()) as { topic: string; subtopic: string; difficulty: string; autoSelected: boolean };
    expect(auto).toMatchObject({ subtopic: "Memoization", autoSelected: true, difficulty: "easy" });
    expect(auto.topic).toBe("Dynamic Programming");
  });

  it("runs a mock interview end to end and returns structured feedback", async () => {
    await signIn();

    h.stub.respond(() => "Hi Arjun, welcome to Zoho. Tell me about your toughest project.");
    const startRes = await interviewStart(req("/api/agent/interview", { targetCompany: "Zoho", interviewType: "technical" }));
    expect(startRes.status).toBe(201);
    const started = (await startRes.json()) as { sessionId: number; message: string; interviewType: string };
    expect(started.message).toContain("Zoho");
    expect(started.interviewType).toBe("technical");

    h.stub.respond(() => "Interesting. What was the time complexity?");
    const reply = await interviewContinue(
      req("/api/agent/interview", { sessionId: started.sessionId, userMessage: "I built a library system." }, "PUT")
    );
    expect(reply.status).toBe(200);
    expect(((await reply.json()) as { message: string }).message).toBe("Interesting. What was the time complexity?");

    h.stub.respond((r) =>
      r.messages.at(-1)!.content.includes("JSON object")
        ? JSON.stringify({
            overallScore: 6.5,
            communication: 7,
            technical: 6,
            confidence: 6,
            strengths: ["clear project narrative"],
            improvements: ["state complexity up front"],
            summary: "Solid, needs more depth.",
            recommendation: "maybe",
          })
        : "Thank you, that is all from me."
    );
    const endRes = await interviewContinue(
      req(
        "/api/agent/interview",
        { sessionId: started.sessionId, userMessage: "Thanks for the opportunity.", endInterview: true },
        "PUT"
      )
    );
    const ended = (await endRes.json()) as { completed: boolean; feedback: Record<string, unknown> };
    expect(ended.completed).toBe(true);
    expect(ended.feedback).toMatchObject({ overallScore: 6.5, recommendation: "maybe" });

    const listRes = await interviewList(req("/api/agent/interview", undefined, "GET"));
    const list = (await listRes.json()) as { interviews: Array<{ overallScore: number; completed: boolean }> };
    expect(list.interviews).toHaveLength(1);
    expect(list.interviews[0]).toMatchObject({ overallScore: 6.5, completed: true });
  });

  it("reviews a resume and lists past reviews", async () => {
    await signIn();

    h.stub.respond(() =>
      JSON.stringify({
        atsScore: 71,
        impactScore: 65,
        clarityScore: 78,
        keywordsFound: ["React", "Node.js"],
        keywordsMissing: ["Docker"],
        strengths: ["clear projects"],
        improvements: [{ section: "Experience", issue: "no metrics", suggestion: "quantify impact" }],
        rewriteSuggestions: [{ original: "Built app", improved: "Shipped app used by 300 students", reason: "impact" }],
        summary: "Above the ATS bar.",
        passATS: true,
      })
    );

    const res = await resumeReview(
      req("/api/agent/resume", {
        targetCompany: "Cognizant GenC Next",
        jobDescription: "Looking for a React developer.",
        resumeText: `ARJUN K\narjun@example.com\n\nEDUCATION\nB.Tech CSE, 2025\n\nPROJECTS\n${"Built a library system. ".repeat(10)}`,
      })
    );
    expect(res.status).toBe(201);
    expect(((await res.json()) as { atsScore: number }).atsScore).toBe(71);

    const list = (await (await resumeList(req("/api/agent/resume", undefined, "GET"))).json()) as {
      reviews: Array<{ atsScore: number; targetCompany: string }>;
    };
    expect(list.reviews).toHaveLength(1);
    expect(list.reviews[0]!.targetCompany).toBe("Cognizant GenC Next");
  });

  it("refuses to submit the same drill twice", async () => {
    await signIn();
    h.stub.respond(() => questionsPayload());
    const { sessionId } = (await (await drill(req("/api/agent/drill", { count: 2 }))).json()) as { sessionId: number };

    await drillSubmit(req("/api/agent/drill/submit", { sessionId, answers: ["A", "B"] }));
    const second = await drillSubmit(req("/api/agent/drill/submit", { sessionId, answers: ["A", "B"] }));
    expect(second.status).toBe(400);
  });

  it("validates drill input instead of passing it to the model", async () => {
    await signIn();
    const res = await drill(req("/api/agent/drill", { count: 500 }));
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("validation_error");
    expect(h.stub.requests).toHaveLength(0);
  });

  it("rejects a resume that is too short", async () => {
    await signIn();
    const res = await resumeReview(req("/api/agent/resume", { targetCompany: "Zoho", resumeText: "tiny" }));
    expect(res.status).toBe(400);
  });

  it("returns 429 once the per-agent budget is exhausted", async () => {
    process.env.RATE_LIMIT_MAX = "2";
    const { resetConfigCache } = await import("@/lib/env");
    resetConfigCache();

    await signIn();
    h.stub.respond(() => questionsPayload());

    expect((await drill(req("/api/agent/drill", { count: 1 }))).status).toBe(201);
    expect((await drill(req("/api/agent/drill", { count: 1 }))).status).toBe(201);

    const blocked = await drill(req("/api/agent/drill", { count: 1 }));
    expect(blocked.status).toBe(429);
    const body = (await blocked.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("rate_limited");
    expect(body.error.message).toMatch(/Try again in \d+s/);

    delete process.env.RATE_LIMIT_MAX;
    resetConfigCache();
  });

  it("returns a clear 503 when Groq rejects the key, without storing a session", async () => {
    await signIn();
    h.stub.respond(() => groqError(401, "Incorrect API key provided"));

    const res = await drill(req("/api/agent/drill", { count: 2 }));
    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("invalid_api_key");
    expect(await h.store.listQuizSessions(1)).toHaveLength(0);
  });

  it("never leaks a stack trace on an unexpected failure", async () => {
    await signIn();
    // A quiz session id that does not exist should be a clean 404.
    const res = await drillSubmit(req("/api/agent/drill/submit", { sessionId: 424242, answers: ["A"] }));
    expect(res.status).toBe(404);
    const text = await res.text();
    expect(text).not.toMatch(/at .*\(.*:\d+:\d+\)/);
    expect(JSON.parse(text)).toMatchObject({ error: { code: "not_found" } });
  });
});
