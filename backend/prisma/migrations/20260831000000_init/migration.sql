-- Initial PrepCrew schema.
--
-- Mirrors prisma/schema.prisma exactly. Prisma remains the source of truth for
-- DDL and applies this file via `prisma migrate deploy`; it is committed in
-- SQL form so the schema is reviewable and so environments that cannot reach
-- Prisma's engine CDN can still be provisioned.
--
-- Column names are camelCase and quoted, matching how Prisma maps model fields.

-- ------------------------------------------------------------------ enums --

CREATE TYPE "QuizStatus" AS ENUM ('pending', 'completed');
CREATE TYPE "InterviewStatus" AS ENUM ('active', 'completed');
CREATE TYPE "Speaker" AS ENUM ('interviewer', 'candidate');
CREATE TYPE "AgentKind" AS ENUM (
  'diagnosis',
  'drill',
  'interview_start',
  'interview_message',
  'resume_review'
);
CREATE TYPE "JobStatus" AS ENUM ('queued', 'active', 'completed', 'failed');

-- --------------------------------------------------------------- accounts --

CREATE TABLE "users" (
  "id"              TEXT PRIMARY KEY,
  "email"           TEXT NOT NULL,
  "name"            TEXT NOT NULL,
  "passwordHash"    TEXT NOT NULL,
  "targetCompanies" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "createdAt"       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"       TIMESTAMP(3) NOT NULL
);
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");
CREATE INDEX "users_createdAt_idx" ON "users"("createdAt");

CREATE TABLE "refresh_tokens" (
  "id"        TEXT PRIMARY KEY,
  "userId"    TEXT NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "revokedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "refresh_tokens_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "refresh_tokens_tokenHash_key" ON "refresh_tokens"("tokenHash");
CREATE INDEX "refresh_tokens_userId_idx" ON "refresh_tokens"("userId");

-- ---------------------------------------------------------------- quizzes --

CREATE TABLE "quiz_sessions" (
  "id"          TEXT PRIMARY KEY,
  "userId"      TEXT NOT NULL,
  "topic"       TEXT NOT NULL,
  "subtopic"    TEXT,
  "difficulty"  INTEGER NOT NULL DEFAULT 1,
  "status"      "QuizStatus" NOT NULL DEFAULT 'pending',
  "score"       DOUBLE PRECISION,
  "total"       INTEGER NOT NULL DEFAULT 0,
  "correct"     INTEGER NOT NULL DEFAULT 0,
  "diagnosedAt" TIMESTAMP(3),
  "startedAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completedAt" TIMESTAMP(3),
  CONSTRAINT "quiz_sessions_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "quiz_sessions_userId_status_idx" ON "quiz_sessions"("userId", "status");
CREATE INDEX "quiz_sessions_userId_completedAt_idx" ON "quiz_sessions"("userId", "completedAt");

CREATE TABLE "quiz_questions" (
  "id"           TEXT PRIMARY KEY,
  "sessionId"    TEXT NOT NULL,
  "prompt"       TEXT NOT NULL,
  "options"      TEXT[] NOT NULL,
  "correctIndex" INTEGER NOT NULL,
  "explanation"  TEXT,
  "difficulty"   INTEGER NOT NULL DEFAULT 1,
  "position"     INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "quiz_questions_sessionId_fkey"
    FOREIGN KEY ("sessionId") REFERENCES "quiz_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "quiz_questions_sessionId_idx" ON "quiz_questions"("sessionId");

CREATE TABLE "quiz_answers" (
  "id"         TEXT PRIMARY KEY,
  "questionId" TEXT NOT NULL,
  "givenIndex" INTEGER,
  "givenText"  TEXT,
  "isCorrect"  BOOLEAN NOT NULL,
  CONSTRAINT "quiz_answers_questionId_fkey"
    FOREIGN KEY ("questionId") REFERENCES "quiz_questions"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "quiz_answers_questionId_key" ON "quiz_answers"("questionId");

-- ------------------------------------------------------------- weak areas --

CREATE TABLE "weak_areas" (
  "id"          TEXT PRIMARY KEY,
  "userId"      TEXT NOT NULL,
  "topic"       TEXT NOT NULL,
  "subtopic"    TEXT NOT NULL,
  "mastery"     DOUBLE PRECISION NOT NULL DEFAULT 0,
  "confidence"  DOUBLE PRECISION NOT NULL DEFAULT 0,
  "samples"     INTEGER NOT NULL DEFAULT 0,
  "prevMastery" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "lastSeen"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"   TIMESTAMP(3) NOT NULL,
  CONSTRAINT "weak_areas_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "weak_areas_userId_topic_subtopic_key" ON "weak_areas"("userId", "topic", "subtopic");
CREATE INDEX "weak_areas_userId_mastery_idx" ON "weak_areas"("userId", "mastery");

-- Rebuild source for the FAISS index. If the embedding model changes the index
-- is regenerated from these rows; nothing is ever stored only as a vector.
CREATE TABLE "question_history" (
  "id"         TEXT PRIMARY KEY,
  "userId"     TEXT NOT NULL,
  "sessionId"  TEXT,
  "topic"      TEXT NOT NULL,
  "subtopic"   TEXT,
  "prompt"     TEXT NOT NULL,
  "difficulty" INTEGER NOT NULL DEFAULT 1,
  "embedderId" TEXT NOT NULL,
  "createdAt"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "question_history_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "question_history_userId_createdAt_idx" ON "question_history"("userId", "createdAt");
CREATE INDEX "question_history_userId_topic_idx" ON "question_history"("userId", "topic");

-- ------------------------------------------------------------- interviews --

CREATE TABLE "interview_sessions" (
  "id"            TEXT PRIMARY KEY,
  "userId"        TEXT NOT NULL,
  "targetCompany" TEXT NOT NULL,
  "interviewType" TEXT NOT NULL,
  "status"        "InterviewStatus" NOT NULL DEFAULT 'active',
  "exchanges"     INTEGER NOT NULL DEFAULT 0,
  "feedback"      JSONB,
  "score"         DOUBLE PRECISION,
  "startedAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completedAt"   TIMESTAMP(3),
  CONSTRAINT "interview_sessions_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "interview_sessions_userId_status_idx" ON "interview_sessions"("userId", "status");

CREATE TABLE "interview_exchanges" (
  "id"             TEXT PRIMARY KEY,
  "sessionId"      TEXT NOT NULL,
  "role"           "Speaker" NOT NULL,
  "content"        TEXT NOT NULL,
  "probedWeakArea" BOOLEAN NOT NULL DEFAULT false,
  "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "interview_exchanges_sessionId_fkey"
    FOREIGN KEY ("sessionId") REFERENCES "interview_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "interview_exchanges_sessionId_createdAt_idx" ON "interview_exchanges"("sessionId", "createdAt");

-- ---------------------------------------------------------------- resumes --

CREATE TABLE "resume_reviews" (
  "id"             TEXT PRIMARY KEY,
  "userId"         TEXT NOT NULL,
  "targetCompany"  TEXT NOT NULL,
  "jobDescription" TEXT,
  "resumeText"     TEXT NOT NULL,
  "storageKey"     TEXT,
  "atsScore"       DOUBLE PRECISION NOT NULL,
  "feedback"       JSONB NOT NULL,
  "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "resume_reviews_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "resume_reviews_userId_createdAt_idx" ON "resume_reviews"("userId", "createdAt");

-- -------------------------------------------------------------- job queue --

CREATE TABLE "agent_jobs" (
  "id"        TEXT PRIMARY KEY,
  "userId"    TEXT NOT NULL,
  "kind"      "AgentKind" NOT NULL,
  "status"    "JobStatus" NOT NULL DEFAULT 'queued',
  "input"     JSONB NOT NULL,
  "result"    JSONB,
  "error"     TEXT,
  "attempts"  INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "agent_jobs_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "agent_jobs_userId_createdAt_idx" ON "agent_jobs"("userId", "createdAt");
CREATE INDEX "agent_jobs_status_idx" ON "agent_jobs"("status");
