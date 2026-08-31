/**
 * Postgres store (Drizzle ORM). Used whenever `DATABASE_URL` is set.
 */

import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { and, desc, eq } from "drizzle-orm";
import pg from "pg";
import { AppError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { nextWeaknessScore } from "@/lib/scoring";
import * as schema from "@/db/schema";
import type {
  ActivityRecord,
  AttemptInput,
  DataStore,
  InterviewSessionRecord,
  QuizSessionRecord,
  ResumeReviewRecord,
  UserRecord,
  WeakAreaRecord,
} from "./types";
import type { DrillQuestion } from "@/lib/agents/types";

const { Pool } = pg;

function toDate(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export function createPgStore(connectionString: string): DataStore {
  const pool = new Pool({
    connectionString,
    // Serverless/preview hosts close idle sockets aggressively.
    max: Number(process.env.PG_POOL_MAX ?? 10),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });

  pool.on("error", (err) => {
    logger.error("Unexpected Postgres pool error", { error: err.message });
  });

  const db: NodePgDatabase<typeof schema> = drizzle(pool, { schema });

  function requireRow<T>(row: T | undefined, label: string): T {
    if (!row) throw AppError.notFound(`${label} not found`);
    return row;
  }

  return {
    kind: "postgres",

    async ping() {
      try {
        await pool.query("SELECT 1");
        return true;
      } catch (err) {
        logger.warn("Postgres ping failed", { error: err instanceof Error ? err.message : String(err) });
        return false;
      }
    },

    async findUserByEmail(email) {
      const rows = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.email, email.trim().toLowerCase()))
        .limit(1);
      return rows[0] ? toUser(rows[0]) : null;
    },

    async getUser(id) {
      const rows = await db.select().from(schema.users).where(eq(schema.users.id, id)).limit(1);
      return rows[0] ? toUser(rows[0]) : null;
    },

    async upsertUser({ name, email, targetCompanies }) {
      const [row] = await db
        .insert(schema.users)
        .values({ name, email: email.trim().toLowerCase(), targetCompanies })
        .onConflictDoUpdate({
          target: schema.users.email,
          set: { name, targetCompanies },
        })
        .returning();
      return toUser(requireRow(row, "User"));
    },

    async createQuizSession({ userId, topic, questions }) {
      const [row] = await db
        .insert(schema.quizSessions)
        .values({ userId, topic, questions: questions as unknown[] })
        .returning();
      return toQuiz(requireRow(row, "Quiz session"));
    },

    async getQuizSession(id) {
      const rows = await db
        .select()
        .from(schema.quizSessions)
        .where(eq(schema.quizSessions.id, id))
        .limit(1);
      return rows[0] ? toQuiz(rows[0]) : null;
    },

    async completeQuizSession({ id, answers, score }) {
      const [row] = await db
        .update(schema.quizSessions)
        .set({ answers, score, completed: true, completedAt: new Date() })
        .where(eq(schema.quizSessions.id, id))
        .returning();
      return toQuiz(requireRow(row, "Quiz session"));
    },

    async listQuizSessions(userId, limit = 50) {
      const rows = await db
        .select()
        .from(schema.quizSessions)
        .where(eq(schema.quizSessions.userId, userId))
        .orderBy(desc(schema.quizSessions.createdAt))
        .limit(limit);
      return rows.map(toQuiz);
    },

    async listWeakAreas(userId) {
      const rows = await db
        .select()
        .from(schema.weakAreas)
        .where(eq(schema.weakAreas.userId, userId))
        .orderBy(desc(schema.weakAreas.weaknessScore));
      return rows.map(toWeakArea);
    },

    async recordAttempts(userId, attempts: AttemptInput[]) {
      const touched: WeakAreaRecord[] = [];

      for (const attempt of attempts) {
        const existing = await db
          .select()
          .from(schema.weakAreas)
          .where(
            and(
              eq(schema.weakAreas.userId, userId),
              eq(schema.weakAreas.subtopic, attempt.subtopic)
            )
          )
          .limit(1);

        if (existing[0]) {
          const prev = existing[0];
          const [row] = await db
            .update(schema.weakAreas)
            .set({
              topic: attempt.topic || prev.topic,
              attemptCount: prev.attemptCount + attempt.total,
              correctCount: prev.correctCount + attempt.correct,
              weaknessScore: nextWeaknessScore(prev.weaknessScore, attempt.correct, attempt.total),
              lastUpdated: new Date(),
            })
            .where(eq(schema.weakAreas.id, prev.id))
            .returning();
          if (row) touched.push(toWeakArea(row));
        } else {
          const [row] = await db
            .insert(schema.weakAreas)
            .values({
              userId,
              topic: attempt.topic,
              subtopic: attempt.subtopic,
              attemptCount: attempt.total,
              correctCount: attempt.correct,
              weaknessScore: nextWeaknessScore(null, attempt.correct, attempt.total),
              lastUpdated: new Date(),
            })
            .returning();
          if (row) touched.push(toWeakArea(row));
        }
      }

      return touched.sort((a, b) => b.weaknessScore - a.weaknessScore);
    },

    async createInterviewSession({ userId, targetCompany, interviewType, messages }) {
      const [row] = await db
        .insert(schema.interviewSessions)
        .values({ userId, targetCompany, interviewType, messages: messages as unknown[] })
        .returning();
      return toInterview(requireRow(row, "Interview session"));
    },

    async getInterviewSession(id) {
      const rows = await db
        .select()
        .from(schema.interviewSessions)
        .where(eq(schema.interviewSessions.id, id))
        .limit(1);
      return rows[0] ? toInterview(rows[0]) : null;
    },

    async updateInterviewSession(id, patch) {
      const [row] = await db
        .update(schema.interviewSessions)
        .set({
          ...(patch.messages ? { messages: patch.messages as unknown[] } : {}),
          ...(patch.feedback !== undefined
            ? { feedback: (patch.feedback ?? null) as Record<string, unknown> | null }
            : {}),
          ...(patch.overallScore !== undefined ? { overallScore: patch.overallScore } : {}),
          ...(patch.completed !== undefined ? { completed: patch.completed } : {}),
          ...(patch.completedAt !== undefined
            ? { completedAt: patch.completedAt ? new Date(patch.completedAt) : null }
            : {}),
        })
        .where(eq(schema.interviewSessions.id, id))
        .returning();
      return toInterview(requireRow(row, "Interview session"));
    },

    async listInterviewSessions(userId, limit = 50) {
      const rows = await db
        .select()
        .from(schema.interviewSessions)
        .where(eq(schema.interviewSessions.userId, userId))
        .orderBy(desc(schema.interviewSessions.createdAt))
        .limit(limit);
      return rows.map(toInterview);
    },

    async createResumeReview({ userId, targetCompany, jobDescription, resumeText, atsScore, feedback }) {
      const [row] = await db
        .insert(schema.resumeReviews)
        .values({
          userId,
          targetCompany,
          jobDescription,
          resumeText,
          atsScore,
          feedback: (feedback ?? null) as Record<string, unknown> | null,
        })
        .returning();
      return toResume(requireRow(row, "Resume review"));
    },

    async listResumeReviews(userId, limit = 20) {
      const rows = await db
        .select()
        .from(schema.resumeReviews)
        .where(eq(schema.resumeReviews.userId, userId))
        .orderBy(desc(schema.resumeReviews.createdAt))
        .limit(limit);
      return rows.map(toResume);
    },

    async logActivity({ userId, activityType, description, metadata }) {
      await db.insert(schema.activityLog).values({
        userId,
        activityType,
        description,
        metadata: metadata ?? {},
      });
    },

    async listActivity(userId, limit = 20) {
      const rows = await db
        .select()
        .from(schema.activityLog)
        .where(eq(schema.activityLog.userId, userId))
        .orderBy(desc(schema.activityLog.createdAt))
        .limit(limit);
      return rows.map(toActivity);
    },
  };
}

function toUser(row: typeof schema.users.$inferSelect): UserRecord {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    targetCompanies: row.targetCompanies ?? [],
    createdAt: toDate(row.createdAt) ?? new Date().toISOString(),
  };
}

function toQuiz(row: typeof schema.quizSessions.$inferSelect): QuizSessionRecord {
  return {
    id: row.id,
    userId: row.userId,
    topic: row.topic,
    questions: (row.questions ?? []) as DrillQuestion[],
    answers: (row.answers ?? []) as string[],
    score: row.score ?? 0,
    completed: Boolean(row.completed),
    createdAt: toDate(row.createdAt) ?? new Date().toISOString(),
    completedAt: toDate(row.completedAt),
  };
}

function toWeakArea(row: typeof schema.weakAreas.$inferSelect): WeakAreaRecord {
  return {
    id: row.id,
    userId: row.userId,
    topic: row.topic,
    subtopic: row.subtopic,
    attemptCount: row.attemptCount ?? 0,
    correctCount: row.correctCount ?? 0,
    weaknessScore: row.weaknessScore ?? 0,
    lastUpdated: toDate(row.lastUpdated) ?? new Date().toISOString(),
  };
}

function toInterview(row: typeof schema.interviewSessions.$inferSelect): InterviewSessionRecord {
  return {
    id: row.id,
    userId: row.userId,
    targetCompany: row.targetCompany,
    interviewType: row.interviewType,
    messages: (row.messages ?? []) as InterviewSessionRecord["messages"],
    feedback: (row.feedback ?? null) as InterviewSessionRecord["feedback"],
    overallScore: row.overallScore ?? 0,
    completed: Boolean(row.completed),
    createdAt: toDate(row.createdAt) ?? new Date().toISOString(),
    completedAt: toDate(row.completedAt),
  };
}

function toResume(row: typeof schema.resumeReviews.$inferSelect): ResumeReviewRecord {
  return {
    id: row.id,
    userId: row.userId,
    targetCompany: row.targetCompany,
    jobDescription: row.jobDescription ?? "",
    resumeText: row.resumeText,
    atsScore: row.atsScore ?? 0,
    feedback: (row.feedback ?? null) as ResumeReviewRecord["feedback"],
    createdAt: toDate(row.createdAt) ?? new Date().toISOString(),
  };
}

function toActivity(row: typeof schema.activityLog.$inferSelect): ActivityRecord {
  return {
    id: row.id,
    userId: row.userId,
    activityType: row.activityType,
    description: row.description,
    metadata: (row.metadata ?? {}) as Record<string, unknown>,
    createdAt: toDate(row.createdAt) ?? new Date().toISOString(),
  };
}
