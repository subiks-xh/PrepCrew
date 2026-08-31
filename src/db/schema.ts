import {
  pgTable,
  serial,
  text,
  integer,
  timestamp,
  jsonb,
  real,
  boolean,
  varchar,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";

/**
 * PrepCrew schema.
 *
 * `weak_areas` is the shared memory of the agent crew: the Diagnostician writes
 * it, and the Drill Sergeant, Interviewer and dashboard all read it. Every
 * table is keyed by `user_id`, so that column is indexed everywhere.
 */

// User profiles
export const users = pgTable(
  "users",
  {
    id: serial("id").primaryKey(),
    name: text("name").notNull(),
    email: text("email").notNull(),
    targetCompanies: text("target_companies").array().notNull().default([]),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [uniqueIndex("users_email_idx").on(t.email)]
);

// Quiz sessions & attempts
export const quizSessions = pgTable(
  "quiz_sessions",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id").notNull(),
    topic: text("topic").notNull(),
    questions: jsonb("questions").notNull().$type<unknown[]>(),
    answers: jsonb("answers").notNull().default([]).$type<string[]>(),
    score: real("score").notNull().default(0),
    completed: boolean("completed").notNull().default(false),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    completedAt: timestamp("completed_at"),
  },
  (t) => [index("quiz_sessions_user_idx").on(t.userId), index("quiz_sessions_created_idx").on(t.createdAt)]
);

// Weak area tracking (per user, per subtopic) — the crew's shared memory
export const weakAreas = pgTable(
  "weak_areas",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id").notNull(),
    topic: text("topic").notNull(),
    subtopic: text("subtopic").notNull(),
    attemptCount: integer("attempt_count").notNull().default(0),
    correctCount: integer("correct_count").notNull().default(0),
    /** 0 = strong, 1 = very weak. */
    weaknessScore: real("weakness_score").notNull().default(1.0),
    lastUpdated: timestamp("last_updated").defaultNow().notNull(),
  },
  (t) => [
    index("weak_areas_user_idx").on(t.userId),
    index("weak_areas_user_score_idx").on(t.userId, t.weaknessScore),
  ]
);

// Mock interview sessions
export const interviewSessions = pgTable(
  "interview_sessions",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id").notNull(),
    targetCompany: text("target_company").notNull(),
    interviewType: varchar("interview_type", { length: 50 }).notNull(), // 'technical' | 'hr' | 'mixed'
    messages: jsonb("messages").notNull().default([]).$type<unknown[]>(),
    feedback: jsonb("feedback").$type<Record<string, unknown> | null>(),
    overallScore: real("overall_score").notNull().default(0),
    completed: boolean("completed").notNull().default(false),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    completedAt: timestamp("completed_at"),
  },
  (t) => [index("interview_sessions_user_idx").on(t.userId)]
);

// Resume reviews
export const resumeReviews = pgTable(
  "resume_reviews",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id").notNull(),
    targetCompany: text("target_company").notNull(),
    jobDescription: text("job_description").notNull().default(""),
    resumeText: text("resume_text").notNull(),
    atsScore: real("ats_score").notNull().default(0),
    feedback: jsonb("feedback").$type<Record<string, unknown> | null>(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("resume_reviews_user_idx").on(t.userId)]
);

// Dashboard / activity log
export const activityLog = pgTable(
  "activity_log",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id").notNull(),
    activityType: varchar("activity_type", { length: 100 }).notNull(),
    description: text("description").notNull(),
    metadata: jsonb("metadata").notNull().default({}).$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("activity_log_user_idx").on(t.userId), index("activity_log_created_idx").on(t.createdAt)]
);
