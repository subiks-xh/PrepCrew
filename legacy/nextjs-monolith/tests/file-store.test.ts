import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createFileStore } from "@/lib/store/file";
import type { DataStore } from "@/lib/store/types";
import type { DrillQuestion } from "@/lib/agents/types";

let dir: string;
let store: DataStore;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "prepcrew-store-"));
  store = createFileStore(dir);
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const question = (subtopic: string, correct = "A. yes"): DrillQuestion => ({
  question: `Question about ${subtopic}?`,
  options: ["A. yes", "B. no"],
  correct,
  explanation: "because",
  topic: "Data Structures & Algorithms",
  subtopic,
  difficulty: "medium",
});

describe("file store", () => {
  it("reports itself as the file implementation and pings successfully", async () => {
    expect(store.kind).toBe("file");
    await expect(store.ping()).resolves.toBe(true);
  });

  it("upserts a user by email, case-insensitively, without duplicating", async () => {
    const first = await store.upsertUser({ name: "Arjun", email: "arjun@example.com", targetCompanies: ["Zoho"] });
    const second = await store.upsertUser({
      name: "Arjun K",
      email: "ARJUN@example.com",
      targetCompanies: ["Zoho", "TCS"],
    });

    expect(second.id).toBe(first.id);
    expect(second.name).toBe("Arjun K");
    expect(second.targetCompanies).toEqual(["Zoho", "TCS"]);
    expect(await store.findUserByEmail("arjun@example.com")).toMatchObject({ id: first.id });
    expect(await store.getUser(9999)).toBeNull();
  });

  it("creates, grades and lists quiz sessions", async () => {
    const user = await store.upsertUser({ name: "A", email: "a@b.com", targetCompanies: [] });
    const session = await store.createQuizSession({
      userId: user.id,
      topic: "SQL & Databases",
      questions: [question("Joins"), question("Indexes")],
    });

    expect(session.completed).toBe(false);
    expect(session.score).toBe(0);

    const done = await store.completeQuizSession({ id: session.id, answers: ["A. yes", "B. no"], score: 0.5 });
    expect(done.completed).toBe(true);
    expect(done.score).toBe(0.5);
    expect(done.completedAt).not.toBeNull();

    const listed = await store.listQuizSessions(user.id);
    expect(listed).toHaveLength(1);
    expect(await store.listQuizSessions(user.id + 1)).toHaveLength(0);
  });

  it("accumulates attempts and decays the weakness score across sessions", async () => {
    const user = await store.upsertUser({ name: "A", email: "a@b.com", targetCompanies: [] });

    const first = await store.recordAttempts(user.id, [
      { topic: "Dynamic Programming", subtopic: "Knapsack", correct: 0, total: 4 },
    ]);
    const afterFirst = first[0]!.weaknessScore;
    expect(afterFirst).toBeGreaterThan(0.8);

    // Four perfect sessions on the same subtopic should pull the score down
    // without erasing the history.
    let last = afterFirst;
    for (let i = 0; i < 4; i++) {
      const rows = await store.recordAttempts(user.id, [
        { topic: "Dynamic Programming", subtopic: "Knapsack", correct: 4, total: 4 },
      ]);
      last = rows[0]!.weaknessScore;
      expect(last).toBeLessThan(afterFirst);
    }

    const all = await store.listWeakAreas(user.id);
    expect(all).toHaveLength(1);
    expect(all[0]!.attemptCount).toBe(20);
    expect(all[0]!.correctCount).toBe(16);
    expect(last).toBeLessThan(0.2);
  });

  it("matches subtopics case-insensitively so the profile does not fragment", async () => {
    const user = await store.upsertUser({ name: "A", email: "a@b.com", targetCompanies: [] });
    await store.recordAttempts(user.id, [{ topic: "SQL", subtopic: "SQL Joins", correct: 0, total: 2 }]);
    const rows = await store.recordAttempts(user.id, [{ topic: "SQL", subtopic: "sql joins", correct: 2, total: 2 }]);

    expect(rows).toHaveLength(1);
    expect(rows[0]!.attemptCount).toBe(4);
    expect(await store.listWeakAreas(user.id)).toHaveLength(1);
  });

  it("returns weak areas weakest-first", async () => {
    const user = await store.upsertUser({ name: "A", email: "a@b.com", targetCompanies: [] });
    await store.recordAttempts(user.id, [
      { topic: "OS", subtopic: "Paging", correct: 4, total: 4 },
      { topic: "DP", subtopic: "Knapsack", correct: 0, total: 4 },
      { topic: "CN", subtopic: "TCP", correct: 2, total: 4 },
    ]);

    const ordered = await store.listWeakAreas(user.id);
    expect(ordered.map((w) => w.subtopic)).toEqual(["Knapsack", "TCP", "Paging"]);
  });

  it("round-trips interview sessions and feedback", async () => {
    const user = await store.upsertUser({ name: "A", email: "a@b.com", targetCompanies: [] });
    const session = await store.createInterviewSession({
      userId: user.id,
      targetCompany: "Zoho",
      interviewType: "technical",
      messages: [{ role: "system", content: "sys" }, { role: "assistant", content: "Hi" }],
    });

    expect(session.completed).toBe(false);
    expect(session.feedback).toBeNull();

    const updated = await store.updateInterviewSession(session.id, {
      messages: [...session.messages, { role: "user", content: "answer" }],
      overallScore: 7.5,
      completed: true,
      completedAt: new Date().toISOString(),
      feedback: {
        overallScore: 7.5,
        communication: 7,
        technical: 8,
        confidence: 7,
        strengths: ["clear"],
        improvements: ["depth"],
        summary: "good",
        recommendation: "hire",
      },
    });

    expect(updated.messages).toHaveLength(3);
    expect(updated.overallScore).toBe(7.5);
    expect(updated.feedback?.recommendation).toBe("hire");

    // A fresh store instance must see the persisted state.
    const reopened = createFileStore(dir);
    const reread = await reopened.getInterviewSession(session.id);
    expect(reread?.overallScore).toBe(7.5);
    expect((await reopened.listInterviewSessions(user.id))).toHaveLength(1);
  });

  it("persists resume reviews and activity", async () => {
    const user = await store.upsertUser({ name: "A", email: "a@b.com", targetCompanies: [] });

    await store.createResumeReview({
      userId: user.id,
      targetCompany: "Cognizant GenC Next",
      jobDescription: "",
      resumeText: "resume text",
      atsScore: 68,
      feedback: null,
    });

    await store.logActivity({
      userId: user.id,
      activityType: "resume_reviewed",
      description: "Resume reviewed",
      metadata: { atsScore: 68 },
    });

    expect(await store.listResumeReviews(user.id)).toHaveLength(1);
    const activity = await store.listActivity(user.id);
    expect(activity).toHaveLength(1);
    expect(activity[0]!.metadata).toEqual({ atsScore: 68 });
  });

  it("writes valid JSON to disk", async () => {
    const user = await store.upsertUser({ name: "A", email: "a@b.com", targetCompanies: [] });
    await store.recordAttempts(user.id, [{ topic: "OS", subtopic: "Paging", correct: 1, total: 2 }]);

    const raw = await readFile(path.join(dir, "prepcrew.json"), "utf8");
    const parsed = JSON.parse(raw) as { users: unknown[]; weakAreas: unknown[] };
    expect(parsed.users).toHaveLength(1);
    expect(parsed.weakAreas).toHaveLength(1);
  });

  it("survives concurrent writes without losing rows", async () => {
    const user = await store.upsertUser({ name: "A", email: "a@b.com", targetCompanies: [] });

    await Promise.all(
      Array.from({ length: 25 }, (_, i) =>
        store.recordAttempts(user.id, [{ topic: "T", subtopic: `sub-${i}`, correct: 1, total: 2 }])
      )
    );

    expect(await store.listWeakAreas(user.id)).toHaveLength(25);
  });

  it("rejects updates to unknown sessions", async () => {
    await expect(store.completeQuizSession({ id: 12345, answers: [], score: 0 })).rejects.toThrow();
    await expect(store.updateInterviewSession(12345, { completed: true })).rejects.toThrow();
  });
});
