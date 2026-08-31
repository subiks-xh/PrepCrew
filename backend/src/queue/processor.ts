/**
 * Queue worker: runs agent jobs and writes their outcome back.
 *
 * This is the only place that talks to the agent service on a job's behalf, so
 * retries, timeouts and failure recording all live in one code path.
 */
import { AgentClient } from "../lib/agentClient.js";
import { ApiError } from "../lib/errors.js";
import { logger } from "../lib/logger.js";
import { store } from "../db/store.js";
import type { JobData } from "./index.js";

const agent = new AgentClient();

interface AgentDiagnosisResponse {
  diagnosis: Record<string, unknown>;
  updatedAreas: unknown[];
  topWeakAreas: unknown[];
}
interface AgentDrillResponse {
  topic: string;
  subtopic: string;
  difficulty: string;
  autoSelected: boolean;
  message: string;
  questions: Array<{
    prompt: string;
    options: string[];
    correctIndex: number;
    explanation: string;
    difficulty: string;
  }>;
}
interface AgentInterviewResponse {
  message: string;
  probedWeakArea: boolean;
  probedTopic: string | null;
  feedback: Record<string, unknown> | null;
}
interface AgentResumeResponse {
  atsScore: number;
  rubric: Record<string, unknown>;
  review: Record<string, unknown>;
}

const DIFFICULTY_LEVEL: Record<string, number> = { easy: 1, medium: 2, hard: 3 };

export async function processJob(data: JobData): Promise<unknown> {
  const { jobId, userId, kind, payload, requestId } = data;
  await store.updateAgentJob(jobId, { status: "active" });

  try {
    const result = await run(kind, userId, payload, requestId);
    await store.updateAgentJob(jobId, { status: "completed", result, error: null });
    return result;
  } catch (error) {
    const message = error instanceof ApiError ? error.message : (error as Error).message;
    await store.updateAgentJob(jobId, { status: "failed", error: message });
    throw error;
  }
}

async function run(
  kind: JobData["kind"],
  userId: string,
  payload: Record<string, unknown>,
  requestId: string
): Promise<unknown> {
  switch (kind) {
    case "diagnosis": {
      const response = await agent.post<AgentDiagnosisResponse>({
        path: "/agents/diagnose",
        requestId,
        body: { userId, ...payload },
      });
      if (typeof payload.sessionId === "string") {
        await store.markSessionDiagnosed(payload.sessionId);
      }
      return response;
    }

    case "drill": {
      const response = await agent.post<AgentDrillResponse>({
        path: "/agents/drill",
        requestId,
        body: { userId, ...payload },
      });
      const sessionId = String(payload.sessionId);
      const level = DIFFICULTY_LEVEL[response.difficulty] ?? 2;
      // Questions are persisted with their correct answers so grading stays
      // server-side; the client only ever receives prompts and options.
      await store.createQuizSession({
        id: sessionId,
        userId,
        topic: response.topic,
        subtopic: response.subtopic,
        difficulty: level,
        questions: response.questions.map((question, index) => ({
          id: `${sessionId}-q${index}`,
          prompt: question.prompt,
          options: question.options,
          correctIndex: question.correctIndex,
          explanation: question.explanation,
          difficulty: DIFFICULTY_LEVEL[question.difficulty] ?? level,
          position: index,
        })),
      });
      return {
        sessionId,
        topic: response.topic,
        subtopic: response.subtopic,
        difficulty: response.difficulty,
        autoSelected: response.autoSelected,
        message: response.message,
        questions: response.questions.map((question, index) => ({
          id: `${sessionId}-q${index}`,
          prompt: question.prompt,
          options: question.options,
        })),
      };
    }

    case "interview_start": {
      const response = await agent.post<AgentInterviewResponse>({
        path: "/agents/interview/start",
        requestId,
        body: { userId, ...payload },
      });
      const sessionId = String(payload.sessionId);
      await store.appendExchanges(sessionId, [{ role: "interviewer", content: response.message }]);
      await store.updateInterviewSession(sessionId, { exchanges: 1 });
      return { sessionId, message: response.message };
    }

    case "interview_message": {
      const sessionId = String(payload.sessionId);
      const response = await agent.post<AgentInterviewResponse>({
        path: "/agents/interview/message",
        requestId,
        body: {
          userId,
          sessionId,
          targetCompany: payload.targetCompany,
          interviewType: payload.interviewType,
          userMessage: payload.userMessage,
          history: payload.transcript,
          end: Boolean(payload.endInterview),
        },
      });

      const transcript = (payload.transcript as Array<Record<string, unknown>>) ?? [];
      await store.appendExchanges(sessionId, [
        { role: "candidate", content: String(payload.userMessage) },
        {
          role: "interviewer",
          content: response.message,
          probedWeakArea: response.probedWeakArea,
        },
      ]);

      const exchanges = transcript.length + 2;
      const completed = Boolean(response.feedback);
      await store.updateInterviewSession(sessionId, {
        exchanges,
        ...(completed
          ? {
              status: "completed",
              completedAt: new Date(),
              feedback: response.feedback,
              score: (response.feedback?.score as number) ?? null,
            }
          : {}),
      });

      return {
        sessionId,
        message: response.message,
        probedWeakArea: response.probedWeakArea,
        probedTopic: response.probedTopic,
        feedback: response.feedback,
        completed,
        exchanges,
      };
    }

    case "resume_review": {
      const response = await agent.post<AgentResumeResponse>({
        path: "/agents/resume/review",
        requestId,
        body: { userId, ...payload },
      });
      const review = await store.createResumeReview({
        id: `rr_${Date.now().toString(36)}`,
        userId,
        targetCompany: String(payload.targetCompany),
        jobDescription: (payload.jobDescription as string) || null,
        resumeText: String(payload.resumeText ?? ""),
        storageKey: (payload.storageKey as string) ?? null,
        atsScore: response.atsScore,
        feedback: { rubric: response.rubric, review: response.review },
      });
      return { reviewId: review.id, atsScore: response.atsScore, rubric: response.rubric, review: response.review };
    }

    default:
      throw new ApiError(400, "validation_error", `Unknown job kind: ${String(kind)}`);
  }
}
