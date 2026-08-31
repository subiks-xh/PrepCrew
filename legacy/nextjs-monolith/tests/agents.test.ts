import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHarness, groqError, type Harness } from "./helpers/harness";
import {
  generateDrill,
  gradeSession,
  normaliseQuestions,
  resolveCorrectOption,
  resolveDrillTarget,
} from "@/lib/agents/drill";
import { diagnose, groupBySubtopic } from "@/lib/agents/diagnostician";
import {
  continueInterview,
  MAX_EXCHANGES,
  normaliseFeedback,
  startInterview,
  trimMessages,
} from "@/lib/agents/interviewer";
import { normaliseResumeFeedback, reviewResume } from "@/lib/agents/resume";
import type { GradedAnswer } from "@/lib/agents/types";

let h: Harness;

beforeEach(async () => {
  h = await createHarness();
});

afterEach(async () => {
  await h.teardown();
});

const seededUser = () => h.store.upsertUser({ name: "Arjun", email: "arjun@example.com", targetCompanies: ["Zoho"] });

/** Two sessions of history that leave "Knapsack" as the clear weak spot. */
async function seedWeakAreas(userId: number) {
  await h.store.recordAttempts(userId, [
    { topic: "Dynamic Programming", subtopic: "Knapsack", correct: 0, total: 4 },
    { topic: "SQL & Databases", subtopic: "Joins", correct: 3, total: 4 },
  ]);
  await h.store.recordAttempts(userId, [
    { topic: "Dynamic Programming", subtopic: "Knapsack", correct: 1, total: 4 },
  ]);
}

// ---------------------------------------------------------------------------
// Drill Sergeant
// ---------------------------------------------------------------------------

describe("resolveDrillTarget", () => {
  it("uses the explicit topic when one is given", async () => {
    const user = await seededUser();
    await seedWeakAreas(user.id);

    const target = await resolveDrillTarget(user.id, "Operating Systems");
    expect(target).toMatchObject({ topic: "Operating Systems", subtopic: "", autoSelected: false });
  });

  it("auto-selects the weakest area and eases difficulty to match", async () => {
    const user = await seededUser();
    await seedWeakAreas(user.id);

    const target = await resolveDrillTarget(user.id);
    expect(target.autoSelected).toBe(true);
    expect(target.subtopic).toBe("Knapsack");
    expect(target.topic).toBe("Dynamic Programming");
    expect(target.difficulty).toBe("easy");
  });

  it("falls back to DSA at medium difficulty for a brand-new student", async () => {
    const user = await seededUser();
    const target = await resolveDrillTarget(user.id);
    expect(target.topic).toBe("Data Structures & Algorithms");
    expect(target.difficulty).toBe("medium");
  });

  it("pushes to hard once the area has been mastered", async () => {
    const user = await seededUser();
    for (let i = 0; i < 6; i++) {
      await h.store.recordAttempts(user.id, [
        { topic: "SQL & Databases", subtopic: "Joins", correct: 4, total: 4 },
      ]);
    }
    const areas = await h.store.listWeakAreas(user.id);
    expect(areas[0]!.subtopic).toBe("Joins");
    const target = await resolveDrillTarget(user.id);
    expect(target.difficulty).toBe("hard");
  });
});

describe("resolveCorrectOption", () => {
  const options = ["A. Recursion", "B. Memoization", "C. Greedy"];

  it("accepts a verbatim copy", () => {
    expect(resolveCorrectOption("B. Memoization", options)).toBe("B. Memoization");
  });
  it("accepts a bare letter", () => {
    expect(resolveCorrectOption("c", options)).toBe("C. Greedy");
  });
  it("accepts a letter with an odd separator", () => {
    expect(resolveCorrectOption("A)", options)).toBe("A. Recursion");
  });
  it("accepts case-different text", () => {
    expect(resolveCorrectOption("a. recursion", options)).toBe("A. Recursion");
  });
  it("returns null when nothing matches", () => {
    expect(resolveCorrectOption("D. Nothing", options)).toBeNull();
    expect(resolveCorrectOption(null, options)).toBeNull();
  });
});

describe("normaliseQuestions", () => {
  const target = {
    topic: "SQL & Databases",
    subtopic: "Joins",
    difficulty: "medium" as const,
    autoSelected: false,
    weaknessScore: null,
  };

  it("keeps well-formed questions and repairs the correct option", () => {
    const out = normaliseQuestions(
      {
        questions: [
          {
            question: "Which join keeps unmatched left rows?",
            options: ["A. INNER", "B. LEFT", "C. CROSS"],
            correct: "B",
            explanation: "LEFT keeps unmatched left rows.",
            topic: "SQL",
            subtopic: "Joins",
            difficulty: "hard",
          },
        ],
      },
      target,
      5
    );

    expect(out).toHaveLength(1);
    expect(out[0]!.correct).toBe("B. LEFT");
    expect(out[0]!.difficulty).toBe("hard");
  });

  it("drops questions whose correct answer cannot be resolved", () => {
    const out = normaliseQuestions(
      {
        questions: [
          { question: "broken?", options: ["A. x", "B. y"], correct: "Z. nope" },
          { question: "good?", options: ["A. x", "B. y"], correct: "A. x" },
        ],
      },
      target,
      5
    );
    expect(out).toHaveLength(1);
    expect(out[0]!.question).toBe("good?");
  });

  it("drops questions with too few options and fills defaults for missing metadata", () => {
    const out = normaliseQuestions(
      { items: [{ question: "solo?", options: ["A. only one"], correct: "A. only one" }] },
      target,
      5
    );
    expect(out).toHaveLength(0);
  });

  it("defaults topic/subtopic/difficulty from the drill target", () => {
    const out = normaliseQuestions(
      { questions: [{ question: "q", options: ["A. a", "B. b"], correct: "A. a" }] },
      target,
      5
    );
    expect(out[0]).toMatchObject({ topic: "SQL & Databases", subtopic: "Joins", difficulty: "medium" });
  });

  it("caps the result at the requested count", () => {
    const many = Array.from({ length: 9 }, (_, i) => ({
      question: `q${i}`,
      options: ["A. a", "B. b"],
      correct: "A. a",
    }));
    expect(normaliseQuestions({ questions: many }, target, 4)).toHaveLength(4);
  });

  it("returns an empty list for a non-array payload", () => {
    expect(normaliseQuestions({ questions: "oops" }, target, 5)).toEqual([]);
    expect(normaliseQuestions(null, target, 5)).toEqual([]);
  });
});

describe("generateDrill", () => {
  it("persists a session, logs activity and returns a coaching message", async () => {
    const user = await seededUser();
    await seedWeakAreas(user.id);

    h.stub.respond(() =>
      JSON.stringify({
        questions: [
          {
            question: "0/1 knapsack with n=3?",
            options: ["A. 2^n", "B. n^2", "C. n", "D. log n"],
            correct: "A. 2^n",
            explanation: "Brute force enumerates every subset.",
            topic: "Dynamic Programming",
            subtopic: "Knapsack",
            difficulty: "easy",
          },
        ],
      })
    );

    const result = await generateDrill({ userId: user.id, count: 1 });

    expect(result.target.subtopic).toBe("Knapsack");
    expect(result.questions).toHaveLength(1);
    expect(result.message).toContain("Knapsack");
    expect(result.message).toMatch(/weakest area/);

    const sessions = await h.store.listQuizSessions(user.id);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]!.completed).toBe(false);

    const activity = await h.store.listActivity(user.id);
    expect(activity[0]!.activityType).toBe("drill_generated");

    // The fast tier is used for high-volume question generation.
    expect(h.stub.requests[0]!.model).toBe("llama-3.1-8b-instant");
    expect(h.stub.requests[0]!.response_format).toEqual({ type: "json_object" });
  });

  it("fails loudly rather than storing an empty session when the model returns nothing usable", async () => {
    const user = await seededUser();
    h.stub.respond(() => JSON.stringify({ questions: [] }));

    await expect(generateDrill({ userId: user.id })).rejects.toMatchObject({ status: 502 });
    expect(await h.store.listQuizSessions(user.id)).toHaveLength(0);
  });

  it("surfaces a Groq rate limit as a 429", async () => {
    const user = await seededUser();
    h.stub.respond(() => groqError(429, "Rate limit reached"));
    await expect(generateDrill({ userId: user.id })).rejects.toMatchObject({ status: 429 });
  });
});

describe("gradeSession", () => {
  it("grades from the stored questions and ignores client-claimed correctness", () => {
    const session = {
      questions: [
        {
          question: "q1",
          options: ["A. x", "B. y"],
          correct: "A. x",
          explanation: "e",
          topic: "T",
          subtopic: "S1",
          difficulty: "medium" as const,
        },
        {
          question: "q2",
          options: ["A. x", "B. y"],
          correct: "B. y",
          explanation: "e",
          topic: "T",
          subtopic: "S2",
          difficulty: "medium" as const,
        },
      ],
      answers: ["A", "A. x"],
    };

    const graded = gradeSession(session);
    expect(graded.correct).toBe(1);
    expect(graded.total).toBe(2);
    expect(graded.score).toBe(0.5);
    expect(graded.results[0]!.isCorrect).toBe(true);
    expect(graded.results[1]!.isCorrect).toBe(false);
    expect(graded.results[1]!.userAnswer).toBe("A. x");
  });

  it("marks unanswered questions as 'Not answered'", () => {
    const session = {
      questions: [
        {
          question: "q1",
          options: ["A. x", "B. y"],
          correct: "A. x",
          explanation: "e",
          topic: "T",
          subtopic: "S",
          difficulty: "medium" as const,
        },
      ],
      answers: [],
    };
    expect(gradeSession(session).results[0]!.userAnswer).toBe("Not answered");
  });
});

// ---------------------------------------------------------------------------
// Diagnostician
// ---------------------------------------------------------------------------

describe("groupBySubtopic", () => {
  const answer = (subtopic: string, isCorrect: boolean, topic = "T"): GradedAnswer => ({
    question: "q",
    topic,
    subtopic,
    userAnswer: "A",
    correctAnswer: "A. x",
    explanation: "",
    isCorrect,
  });

  it("buckets case-insensitively and falls back to the topic, then to General", () => {
    const buckets = groupBySubtopic([
      answer("Joins", true, "SQL"),
      answer("joins", false, "SQL"),
      answer("", true, "OS"),
      answer("", false, ""),
    ]);

    expect(buckets).toHaveLength(3);
    expect(buckets.find((b) => b.subtopic === "Joins")).toEqual({
      topic: "SQL",
      subtopic: "Joins",
      correct: 1,
      total: 2,
    });
    expect(buckets.find((b) => b.subtopic === "OS")?.total).toBe(1);
    expect(buckets.find((b) => b.subtopic === "General")?.total).toBe(1);
  });
});

describe("diagnose", () => {
  const answer = (subtopic: string, isCorrect: boolean): GradedAnswer => ({
    question: "q",
    topic: "Dynamic Programming",
    subtopic,
    userAnswer: "A",
    correctAnswer: "A. x",
    explanation: "",
    isCorrect,
  });

  it("updates the shared weak-area profile and returns a report with the weakest areas", async () => {
    const user = await seededUser();
    h.stub.respond(() => "### Key Weaknesses\nKnapsack.\n\n### What Is Improving\nJoins.\n\n### Recommended Focus\nDrill knapsack.");

    const result = await diagnose({
      userId: user.id,
      answers: [answer("Knapsack", false), answer("Knapsack", false), answer("Memoization", true)],
    });

    expect(result.session).toMatchObject({ total: 3, correct: 1 });
    expect(result.session.missedSubtopics).toEqual(["Knapsack"]);
    expect(result.diagnosis).toContain("Key Weaknesses");

    // Weakest first, and the brand-new subtopic is now tracked.
    expect(result.topWeakAreas[0]!.subtopic).toBe("Knapsack");
    expect(result.topWeakAreas.map((a) => a.subtopic)).toContain("Memoization");
    expect(result.updatedAreas.map((a) => a.subtopic).sort()).toEqual(["Knapsack", "Memoization"]);

    const profile = await h.store.listWeakAreas(user.id);
    expect(profile.map((w) => w.subtopic)).toEqual(["Knapsack", "Memoization"]);

    // The model is shown the persisted profile, not just this session.
    const prompt = h.stub.requests[0]!.messages.at(-1)!.content;
    expect(prompt).toContain("Knapsack");
    expect(prompt).toContain("Memoization");
    expect(prompt).toContain("1/3");
  });

  it("reports a clean session without inventing misses", async () => {
    const user = await seededUser();
    h.stub.respond(() => "report");

    const result = await diagnose({ userId: user.id, answers: [answer("Knapsack", true)] });
    expect(result.session.missedSubtopics).toEqual([]);
    expect(h.stub.requests[0]!.messages.at(-1)!.content).toContain("none — clean session");
  });
});

// ---------------------------------------------------------------------------
// Interviewer
// ---------------------------------------------------------------------------

describe("trimMessages", () => {
  it("always preserves the system prompt", () => {
    const messages = [
      { role: "system" as const, content: "sys" },
      ...Array.from({ length: 80 }, (_, i) => ({
        role: (i % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
        content: `m${i}`,
      })),
    ];
    const trimmed = trimMessages(messages, 11);
    expect(trimmed).toHaveLength(11);
    expect(trimmed[0]!.content).toBe("sys");
    expect(trimmed.at(-1)!.content).toBe("m79");
  });

  it("leaves short conversations untouched", () => {
    const messages = [
      { role: "system" as const, content: "sys" },
      { role: "user" as const, content: "hi" },
    ];
    expect(trimMessages(messages, 10)).toBe(messages);
  });
});

describe("normaliseFeedback", () => {
  it("clamps out-of-range scores and defaults a missing recommendation", () => {
    const fb = normaliseFeedback({
      overallScore: 42,
      communication: -3,
      technical: "8",
      strengths: ["a", 1, "b"],
      improvements: "not an array",
      summary: "  ok  ",
    });
    expect(fb.overallScore).toBe(10);
    expect(fb.communication).toBe(0);
    expect(fb.technical).toBe(8);
    expect(fb.strengths).toEqual(["a", "b"]);
    expect(fb.improvements).toEqual([]);
    expect(fb.summary).toBe("ok");
    expect(fb.recommendation).toBe("maybe");
  });

  it("keeps a valid recommendation", () => {
    expect(normaliseFeedback({ recommendation: "no" }).recommendation).toBe("no");
  });
});

describe("interview sessions", () => {
  it("primes the interviewer with the student's weak areas", async () => {
    const user = await seededUser();
    await seedWeakAreas(user.id);
    h.stub.respond(() => "Welcome. Tell me about a time you optimised a DP solution.");

    const started = await startInterview({ userId: user.id, targetCompany: "Zoho", interviewType: "technical" });
    expect(started.message).toContain("Welcome");
    expect(started.probedAreas[0]).toBe("Knapsack");

    const stored = await h.store.getInterviewSession(started.sessionId);
    const systemPrompt = stored!.messages[0]!.content;
    expect(systemPrompt).toContain("Zoho");
    expect(systemPrompt).toContain("Knapsack");
    expect(systemPrompt).toContain("weak areas");
  });

  it("records each exchange and persists the transcript", async () => {
    const user = await seededUser();
    h.stub.respond(() => "Opening question.");
    const started = await startInterview({ userId: user.id, targetCompany: "TCS", interviewType: "hr" });

    h.stub.respond(() => "Good. Follow-up question.");
    const reply = await continueInterview({
      sessionId: started.sessionId,
      userId: user.id,
      userMessage: "I led the library automation project.",
    });

    expect(reply.completed).toBe(false);
    expect(reply.message).toBe("Good. Follow-up question.");
    expect(reply.exchanges).toBe(1);

    const stored = await h.store.getInterviewSession(started.sessionId);
    expect(stored!.messages.map((m) => m.role)).toEqual(["system", "assistant", "user", "assistant"]);
  });

  it("ends the round with structured feedback and marks the session complete", async () => {
    const user = await seededUser();
    h.stub.respond(() => "Opening.");
    const started = await startInterview({ userId: user.id, targetCompany: "Zoho", interviewType: "mixed" });

    h.stub.respond((req) =>
      req.messages.at(-1)!.content.includes("JSON object")
        ? JSON.stringify({
            overallScore: 7,
            communication: 8,
            technical: 6,
            confidence: 7,
            strengths: ["structured answers"],
            improvements: ["add complexity analysis"],
            summary: "Solid overall.",
            recommendation: "hire",
          })
        : "Thanks for your time — solid round."
    );

    const done = await continueInterview({
      sessionId: started.sessionId,
      userId: user.id,
      userMessage: "Thank you.",
      endInterview: true,
    });

    expect(done.completed).toBe(true);
    expect(done.feedback).toMatchObject({ overallScore: 7, recommendation: "hire" });
    expect(done.message).toBe("Thanks for your time — solid round.");

    const stored = await h.store.getInterviewSession(started.sessionId);
    expect(stored!.completed).toBe(true);
    expect(stored!.overallScore).toBe(7);
    expect(stored!.completedAt).not.toBeNull();
  });

  it("auto-closes once the exchange limit is reached", async () => {
    const user = await seededUser();
    h.stub.respond(() => "q");
    const started = await startInterview({ userId: user.id, targetCompany: "Zoho", interviewType: "technical" });

    h.stub.respond((req) =>
      req.messages.at(-1)!.content.includes("JSON object")
        ? JSON.stringify({ overallScore: 5, summary: "ok", recommendation: "maybe" })
        : "next"
    );

    let last;
    for (let i = 0; i < MAX_EXCHANGES; i++) {
      last = await continueInterview({
        sessionId: started.sessionId,
        userId: user.id,
        userMessage: `answer ${i}`,
      });
    }
    expect(last!.completed).toBe(true);
    expect(last!.feedback).not.toBeNull();
  });

  it("refuses to let one student continue another student's interview", async () => {
    const owner = await seededUser();
    const intruder = await h.store.upsertUser({ name: "Mallory", email: "m@x.com", targetCompanies: [] });

    h.stub.respond(() => "Opening.");
    const started = await startInterview({ userId: owner.id, targetCompany: "Zoho", interviewType: "hr" });

    await expect(
      continueInterview({ sessionId: started.sessionId, userId: intruder.id, userMessage: "hi" })
    ).rejects.toMatchObject({ status: 401 });
  });

  it("rejects a second attempt to end an interview", async () => {
    const user = await seededUser();
    h.stub.respond(() => "Opening.");
    const started = await startInterview({ userId: user.id, targetCompany: "Zoho", interviewType: "hr" });

    h.stub.respond((req) =>
      req.messages.at(-1)!.content.includes("JSON object")
        ? JSON.stringify({ overallScore: 5, recommendation: "maybe" })
        : "bye"
    );
    await continueInterview({ sessionId: started.sessionId, userId: user.id, userMessage: "bye", endInterview: true });

    await expect(
      continueInterview({ sessionId: started.sessionId, userId: user.id, userMessage: "again", endInterview: true })
    ).rejects.toMatchObject({ status: 400 });
  });

  it("404s on an unknown session", async () => {
    const user = await seededUser();
    await expect(
      continueInterview({ sessionId: 999_999, userId: user.id, userMessage: "hi" })
    ).rejects.toMatchObject({ status: 404 });
  });
});

// ---------------------------------------------------------------------------
// Resume Reviewer
// ---------------------------------------------------------------------------

describe("normaliseResumeFeedback", () => {
  it("coerces nested lists and derives passATS from the score", () => {
    const fb = normaliseResumeFeedback({
      atsScore: "72.6",
      impactScore: 60,
      clarityScore: 80,
      keywordsFound: ["React", 5],
      keywordsMissing: [],
      strengths: ["clear layout"],
      improvements: [
        { section: "Experience", issue: "no metrics", suggestion: "add numbers" },
        { section: "Skills", issue: "", suggestion: "group by proficiency" },
        { section: "Empty", issue: "", suggestion: "" },
        "junk",
      ],
      rewriteSuggestions: [{ original: "worked on x", improved: "Shipped x", reason: "action verb" }, { improved: "" }],
      summary: " Good ",
    });

    expect(fb.atsScore).toBe(73);
    expect(fb.keywordsFound).toEqual(["React"]);
    // Both populated entries survive; the empty one and the string are dropped.
    expect(fb.improvements).toEqual([
      { section: "Experience", issue: "no metrics", suggestion: "add numbers" },
      { section: "Skills", issue: "", suggestion: "group by proficiency" },
    ]);
    expect(fb.rewriteSuggestions).toHaveLength(1);
    expect(fb.summary).toBe("Good");
    expect(fb.passATS).toBe(true);
  });

  it("respects an explicit passATS=false even with a high score", () => {
    expect(normaliseResumeFeedback({ atsScore: 95, passATS: false }).passATS).toBe(false);
  });
});

describe("reviewResume", () => {
  const resume = `${"x".repeat(200)}`;

  it("stores the review, logs activity and returns the score", async () => {
    const user = await seededUser();
    h.stub.respond(() =>
      JSON.stringify({
        atsScore: 64,
        impactScore: 55,
        clarityScore: 70,
        keywordsFound: ["React"],
        keywordsMissing: ["System Design"],
        strengths: ["projects"],
        improvements: [{ section: "Experience", issue: "no impact", suggestion: "quantify" }],
        rewriteSuggestions: [{ original: "Built app", improved: "Shipped app used by 300 students", reason: "impact" }],
        summary: "Decent base.",
        passATS: false,
      })
    );

    const result = await reviewResume({ userId: user.id, targetCompany: "Cognizant GenC Next", resumeText: resume });
    expect(result.atsScore).toBe(64);
    expect(result.feedback.passATS).toBe(false);

    const reviews = await h.store.listResumeReviews(user.id);
    expect(reviews).toHaveLength(1);
    expect(reviews[0]!.resumeText).toBe(resume);

    expect((await h.store.listActivity(user.id))[0]!.activityType).toBe("resume_reviewed");
  });

  it("warns the reviewer about topics the Diagnostician flagged as weak", async () => {
    const user = await seededUser();
    await seedWeakAreas(user.id);
    h.stub.respond(() => JSON.stringify({ atsScore: 50 }));

    await reviewResume({ userId: user.id, targetCompany: "Zoho", resumeText: resume });
    expect(h.stub.requests[0]!.messages.at(-1)!.content).toContain("Knapsack");
  });

  it("rejects a resume that is too short to review", async () => {
    const user = await seededUser();
    await expect(reviewResume({ userId: user.id, targetCompany: "Zoho", resumeText: "too short" })).rejects.toMatchObject(
      { status: 400 }
    );
    expect(h.stub.requests).toHaveLength(0);
  });
});
