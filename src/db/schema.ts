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
} from "drizzle-orm/pg-core";

// User profiles
export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  targetCompanies: text("target_companies").array().default([]),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Quiz sessions & attempts
export const quizSessions = pgTable("quiz_sessions", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull(),
  topic: text("topic").notNull(),
  questions: jsonb("questions").notNull(), // array of {q, options, correct, explanation}
  answers: jsonb("answers").default([]), // array of user answers
  score: real("score").default(0),
  completed: boolean("completed").default(false),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  completedAt: timestamp("completed_at"),
});

// Weak area tracking (per user, per topic)
export const weakAreas = pgTable("weak_areas", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull(),
  topic: text("topic").notNull(),
  subtopic: text("subtopic").notNull(),
  attemptCount: integer("attempt_count").default(0),
  correctCount: integer("correct_count").default(0),
  weaknessScore: real("weakness_score").default(1.0), // 0=strong, 1=very weak
  lastUpdated: timestamp("last_updated").defaultNow().notNull(),
});

// Mock interview sessions
export const interviewSessions = pgTable("interview_sessions", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull(),
  targetCompany: text("target_company").notNull(),
  interviewType: varchar("interview_type", { length: 50 }).notNull(), // 'technical' | 'hr' | 'mixed'
  messages: jsonb("messages").notNull().default([]), // chat history
  feedback: jsonb("feedback").default(null), // structured feedback object
  overallScore: real("overall_score").default(0),
  completed: boolean("completed").default(false),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  completedAt: timestamp("completed_at"),
});

// Resume reviews
export const resumeReviews = pgTable("resume_reviews", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull(),
  targetCompany: text("target_company").notNull(),
  jobDescription: text("job_description").notNull(),
  resumeText: text("resume_text").notNull(),
  atsScore: real("ats_score").default(0),
  feedback: jsonb("feedback").default(null), // {strengths, improvements, keywords, rewrite_suggestions}
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Dashboard / activity log
export const activityLog = pgTable("activity_log", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull(),
  activityType: varchar("activity_type", { length: 100 }).notNull(),
  description: text("description").notNull(),
  metadata: jsonb("metadata").default({}),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});
