/**
 * File-backed store.
 *
 * Used whenever `DATABASE_URL` is not set, which makes the app runnable with
 * zero infrastructure — useful for local development, demos and the CI test
 * suite. Data lives in a single JSON document written atomically (temp file +
 * rename) so a crash mid-write cannot corrupt it.
 *
 * Not intended for multi-instance production deployments: use Postgres there.
 */

import { promises as fs } from "node:fs";
import path from "node:path";
import { config } from "@/lib/env";
import { logger } from "@/lib/logger";
import { nextWeaknessScore } from "@/lib/scoring";
import type {
  ActivityRecord,
  AttemptInput,
  DataStore,
  InterviewMessage,
  InterviewSessionRecord,
  QuizSessionRecord,
  ResumeReviewRecord,
  UserRecord,
  WeakAreaRecord,
} from "./types";

interface FileDb {
  seq: Record<string, number>;
  users: UserRecord[];
  quizSessions: QuizSessionRecord[];
  weakAreas: WeakAreaRecord[];
  interviewSessions: InterviewSessionRecord[];
  resumeReviews: ResumeReviewRecord[];
  activityLog: ActivityRecord[];
}

const EMPTY_DB: FileDb = {
  seq: {},
  users: [],
  quizSessions: [],
  weakAreas: [],
  interviewSessions: [],
  resumeReviews: [],
  activityLog: [],
};

function emptyDb(): FileDb {
  return JSON.parse(JSON.stringify(EMPTY_DB)) as FileDb;
}

export function createFileStore(dataDir = config().dataDir): DataStore {
  const file = path.resolve(process.cwd(), dataDir, "prepcrew.json");
  let db: FileDb | null = null;
  /** Serialises writes so concurrent requests cannot interleave a read-modify-write. */
  let chain: Promise<unknown> = Promise.resolve();

  async function load(): Promise<FileDb> {
    if (db) return db;
    try {
      const raw = await fs.readFile(file, "utf8");
      const parsed = JSON.parse(raw) as Partial<FileDb>;
      db = { ...emptyDb(), ...parsed, seq: { ...EMPTY_DB.seq, ...(parsed.seq ?? {}) } };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
        logger.warn("Could not read file store, starting empty", { file, error: String(err) });
      }
      db = emptyDb();
    }
    return db;
  }

  async function persist(): Promise<void> {
    if (!db) return;
    await fs.mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(db, null, 2), "utf8");
    await fs.rename(tmp, file);
  }

  /** Run a mutation under the write lock. */
  function mutate<T>(fn: (current: FileDb) => T | Promise<T>): Promise<T> {
    const next = chain.then(async () => {
      const current = await load();
      const result = await fn(current);
      await persist();
      return result;
    });
    // Keep the chain alive even if this mutation throws.
    chain = next.catch(() => undefined);
    return next;
  }

  function read<T>(fn: (current: FileDb) => T): Promise<T> {
    return chain.then(async () => fn(await load()));
  }

  function nextId(current: FileDb, table: string): number {
    const id = (current.seq[table] ?? 0) + 1;
    current.seq[table] = id;
    return id;
  }

  return {
    kind: "file",

    async ping() {
      try {
        await load();
        return true;
      } catch {
        return false;
      }
    },

    findUserByEmail(email) {
      const needle = email.trim().toLowerCase();
      return read((d) => d.users.find((u) => u.email.toLowerCase() === needle) ?? null);
    },

    getUser(id) {
      return read((d) => d.users.find((u) => u.id === id) ?? null);
    },

    upsertUser({ name, email, targetCompanies }) {
      return mutate((d) => {
        const needle = email.trim().toLowerCase();
        const existing = d.users.find((u) => u.email.toLowerCase() === needle);
        if (existing) {
          existing.name = name;
          existing.targetCompanies = targetCompanies;
          return existing;
        }
        const user: UserRecord = {
          id: nextId(d, "users"),
          name,
          email: email.trim().toLowerCase(),
          targetCompanies,
          createdAt: new Date().toISOString(),
        };
        d.users.push(user);
        return user;
      });
    },

    createQuizSession({ userId, topic, questions }) {
      return mutate((d) => {
        const session: QuizSessionRecord = {
          id: nextId(d, "quizSessions"),
          userId,
          topic,
          questions,
          answers: [],
          score: 0,
          completed: false,
          createdAt: new Date().toISOString(),
          completedAt: null,
        };
        d.quizSessions.push(session);
        return session;
      });
    },

    getQuizSession(id) {
      return read((d) => d.quizSessions.find((s) => s.id === id) ?? null);
    },

    async completeQuizSession({ id, answers, score }) {
      return mutate((d) => {
        const session = d.quizSessions.find((s) => s.id === id);
        if (!session) throw new Error(`Quiz session ${id} not found`);
        session.answers = answers;
        session.score = score;
        session.completed = true;
        session.completedAt = new Date().toISOString();
        return session;
      });
    },

    listQuizSessions(userId, limit = 50) {
      return read((d) =>
        d.quizSessions
          .filter((s) => s.userId === userId)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .slice(0, limit)
      );
    },

    async listWeakAreas(userId) {
      const rows = await read((d) => d.weakAreas.filter((w) => w.userId === userId));
      return [...rows].sort((a, b) => b.weaknessScore - a.weaknessScore);
    },

    async recordAttempts(userId, attempts: AttemptInput[]) {
      return mutate((d) => {
        const now = new Date().toISOString();
        const touched: WeakAreaRecord[] = [];

        for (const attempt of attempts) {
          const key = attempt.subtopic.trim().toLowerCase();
          const existing = d.weakAreas.find(
            (w) => w.userId === userId && w.subtopic.trim().toLowerCase() === key
          );

          if (existing) {
            existing.topic = attempt.topic || existing.topic;
            existing.attemptCount += attempt.total;
            existing.correctCount += attempt.correct;
            existing.weaknessScore = nextWeaknessScore(
              existing.weaknessScore,
              attempt.correct,
              attempt.total
            );
            existing.lastUpdated = now;
            touched.push(existing);
          } else {
            const created: WeakAreaRecord = {
              id: nextId(d, "weakAreas"),
              userId,
              topic: attempt.topic,
              subtopic: attempt.subtopic,
              attemptCount: attempt.total,
              correctCount: attempt.correct,
              weaknessScore: nextWeaknessScore(null, attempt.correct, attempt.total),
              lastUpdated: now,
            };
            d.weakAreas.push(created);
            touched.push(created);
          }
        }

        return [...touched].sort((a, b) => b.weaknessScore - a.weaknessScore);
      });
    },

    createInterviewSession({ userId, targetCompany, interviewType, messages }) {
      return mutate((d) => {
        const session: InterviewSessionRecord = {
          id: nextId(d, "interviewSessions"),
          userId,
          targetCompany,
          interviewType,
          messages: messages as InterviewMessage[],
          feedback: null,
          overallScore: 0,
          completed: false,
          createdAt: new Date().toISOString(),
          completedAt: null,
        };
        d.interviewSessions.push(session);
        return session;
      });
    },

    getInterviewSession(id) {
      return read((d) => d.interviewSessions.find((s) => s.id === id) ?? null);
    },

    async updateInterviewSession(id, patch) {
      return mutate((d) => {
        const session = d.interviewSessions.find((s) => s.id === id);
        if (!session) throw new Error(`Interview session ${id} not found`);
        Object.assign(session, patch);
        return session;
      });
    },

    listInterviewSessions(userId, limit = 50) {
      return read((d) =>
        d.interviewSessions
          .filter((s) => s.userId === userId)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .slice(0, limit)
      );
    },

    createResumeReview({ userId, targetCompany, jobDescription, resumeText, atsScore, feedback }) {
      return mutate((d) => {
        const review: ResumeReviewRecord = {
          id: nextId(d, "resumeReviews"),
          userId,
          targetCompany,
          jobDescription,
          resumeText,
          atsScore,
          feedback,
          createdAt: new Date().toISOString(),
        };
        d.resumeReviews.push(review);
        return review;
      });
    },

    listResumeReviews(userId, limit = 20) {
      return read((d) =>
        d.resumeReviews
          .filter((r) => r.userId === userId)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .slice(0, limit)
      );
    },

    async logActivity({ userId, activityType, description, metadata }) {
      await mutate((d) => {
        d.activityLog.push({
          id: nextId(d, "activityLog"),
          userId,
          activityType,
          description,
          metadata: metadata ?? {},
          createdAt: new Date().toISOString(),
        });
      });
    },

    listActivity(userId, limit = 20) {
      return read((d) =>
        d.activityLog
          .filter((a) => a.userId === userId)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .slice(0, limit)
      );
    },
  };
}
