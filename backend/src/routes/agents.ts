/**
 * Every agent-triggering endpoint.
 *
 * None of them call the agent service inline. They enqueue a BullMQ job and
 * return 202 with a job id, because an agent run takes 5-30 seconds and holding
 * an HTTP request open that long is how a service falls over under load.
 */
import { Router } from "express";
import { z } from "zod";
import { asyncHandler } from "../lib/asyncHandler.js";
import { store } from "../db/store.js";
import { conflict, forbidden, notFound, badRequest } from "../lib/errors.js";
import { requireAuth } from "../lib/httpErrors.js";
import { newId } from "../lib/ids.js";
import { llmLimiter, uploadLimiter } from "../lib/rateLimit.js";
import { parseBody, parseQuery } from "../lib/validate.js";
import { getQueue, type JobData } from "../queue/index.js";
import { grade, normaliseAnswer } from "../lib/grading.js";
import { storage } from "../lib/storage.js";

export const agentsRouter = Router();

async function enqueue(
  userId: string,
  kind: JobData["kind"],
  payload: Record<string, unknown>,
  requestId: string
) {
  const jobId = newId();
  await store.createAgentJob({ id: jobId, userId, kind, input: payload });
  await getQueue().add(
    kind,
    { jobId, userId, kind, requestId, payload },
    {
      jobId,
      attempts: 2,
      backoff: { type: "exponential", delay: 2000 },
      removeOnComplete: { age: 3600 },
      removeOnFail: { age: 86_400 },
    }
  );
  return jobId;
}

function accepted(res: import("express").Response, jobId: string, kind: string) {
  res.status(202).json({ jobId, kind, status: "queued", pollUrl: `/api/v1/jobs/${jobId}` });
}

// ------------------------------------------------------------------- quiz ----

const submitSchema = z.object({
  sessionId: z.string().min(1).max(64),
  answers: z.array(
    z.object({
      questionId: z.string().min(1).max(64),
      answer: z.union([z.string(), z.number()]).nullable().optional(),
    })
  ).max(100),
});

agentsRouter.post(
  "/quiz/submit",
  asyncHandler(async (req, res) => {
    const authed = requireAuth(req);
    const input = parseBody(req, submitSchema);

    const session = await store.findSessionForGrading(input.sessionId);
    if (!session) throw notFound("No such quiz session");
    if (session.userId !== authed.userId) throw forbidden();
    if (session.status === "completed") throw conflict("This quiz has already been submitted");

    // Graded here, from the stored correct answers. A client cannot improve its
    // score by editing the payload, because the payload never contains a score.
    const expected = session.questions.map((question) => String(question.correctIndex));
    const given = session.questions.map((question) => {
      const entry = input.answers.find((answer) => answer.questionId === question.id);
      return entry?.answer === undefined || entry.answer === null ? "" : String(entry.answer);
    });
    const graded = grade(given, expected);

    await store.completeQuizSession({
      sessionId: session.id,
      score: graded.score,
      correct: graded.correct,
      total: graded.total,
      answers: session.questions.map((question, index) => ({
        questionId: question.id,
        givenIndex: Number.isInteger(Number(given[index])) ? Number(given[index]) : null,
        givenText: given[index] || null,
        isCorrect: normaliseAnswer(given[index]) === normaliseAnswer(expected[index]),
      })),
    });

    res.json({
      sessionId: session.id,
      score: graded.score,
      correct: graded.correct,
      total: graded.total,
      results: session.questions.map((question, index) => ({
        questionId: question.id,
        given: given[index] ?? "",
        correctIndex: question.correctIndex,
        isCorrect: normaliseAnswer(given[index]) === normaliseAnswer(expected[index]),
        explanation: question.explanation,
      })),
    });
  })
);

// -------------------------------------------------------------- diagnosis ----

const diagnosisSchema = z
  .object({ sessionId: z.string().min(1).max(64) })
  .or(z.object({ answers: z.array(z.unknown()).min(1).max(100) }));

agentsRouter.post(
  "/diagnosis",
  llmLimiter,
  asyncHandler(async (req, res) => {
    const authed = requireAuth(req);
    const input = parseBody(req, diagnosisSchema);
    const requestId = String(res.req.headers["x-request-id"] ?? "");

    let answers: Array<Record<string, unknown>>;
    let topic = "General";
    let sessionId: string | null = null;

    if ("sessionId" in input) {
      const session = await store.findSessionForGrading(input.sessionId);
      if (!session) throw notFound("No such quiz session");
      if (session.userId !== authed.userId) throw forbidden();
      if (session.status !== "completed") throw conflict("Submit the quiz before diagnosing it");
      sessionId = session.id;
      topic = session.topic;

      const transcript = await store.quizAnswersForSession(session.id);
      answers = transcript.map((row) => ({
        prompt: row.prompt,
        subtopic: row.subtopic,
        given: row.givenText,
        expected: String(row.correctIndex),
        correct: row.isCorrect,
      }));
      if (!answers.length) throw badRequest("That session has no recorded answers");
    } else {
      answers = input.answers as Array<Record<string, unknown>>;
    }

    const jobId = await enqueue(
      authed.userId,
      "diagnosis",
      { answers, topic, sessionId },
      requestId
    );
    accepted(res, jobId, "diagnosis");
  })
);

// ------------------------------------------------------------------ drill ----

const drillSchema = z.object({
  topic: z.string().min(1).max(120).optional(),
  count: z.number().int().min(1).max(10).default(3),
});

agentsRouter.post(
  "/drill",
  llmLimiter,
  asyncHandler(async (req, res) => {
    const authed = requireAuth(req);
    const input = parseBody(req, drillSchema);
    const sessionId = newId();
    const jobId = await enqueue(
      authed.userId,
      "drill",
      { ...input, sessionId },
      String(res.req.headers["x-request-id"] ?? "")
    );
    accepted(res, jobId, "drill");
  })
);

// -------------------------------------------------------------- interview ----

const interviewStart = z.object({
  targetCompany: z.string().min(1).max(120),
  interviewType: z.string().min(1).max(60).default("technical"),
});

agentsRouter.post(
  "/interview/start",
  llmLimiter,
  asyncHandler(async (req, res) => {
    const authed = requireAuth(req);
    const input = parseBody(req, interviewStart);
    const sessionId = newId();
    await store.createInterviewSession({
      id: sessionId,
      userId: authed.userId,
      targetCompany: input.targetCompany,
      interviewType: input.interviewType,
    });
    const jobId = await enqueue(
      authed.userId,
      "interview_start",
      { sessionId, ...input },
      String(res.req.headers["x-request-id"] ?? "")
    );
    res.status(202).json({ jobId, sessionId, kind: "interview_start", status: "queued", pollUrl: `/api/v1/jobs/${jobId}` });
  })
);

const interviewMessage = z.object({
  sessionId: z.string().min(1).max(64),
  userMessage: z.string().min(1).max(4000),
  endInterview: z.boolean().default(false),
});

agentsRouter.post(
  "/interview/message",
  llmLimiter,
  asyncHandler(async (req, res) => {
    const authed = requireAuth(req);
    const input = parseBody(req, interviewMessage);

    const session = await store.findInterviewSession(input.sessionId);
    if (!session) throw notFound("No such interview");
    if (session.userId !== authed.userId) throw forbidden();
    if (session.status === "completed") throw conflict("This interview has already ended");

    const transcript = await store.interviewTranscript(input.sessionId);
    const jobId = await enqueue(
      authed.userId,
      "interview_message",
      {
        sessionId: input.sessionId,
        targetCompany: session.targetCompany,
        interviewType: session.interviewType,
        userMessage: input.userMessage,
        endInterview: input.endInterview,
        transcript: transcript.map((turn) => ({
          role: turn.role,
          content: turn.content,
          probedWeakArea: Boolean(turn.probedWeakArea),
          probedTopic: turn.probedTopic ?? null,
        })),
      },
      String(res.req.headers["x-request-id"] ?? "")
    );
    accepted(res, jobId, "interview_message");
  })
);

// ----------------------------------------------------------------- resume ----

const resumeSchema = z.object({
  targetCompany: z.string().min(1).max(120),
  jobDescription: z.string().max(8000).optional(),
  resumeText: z.string().min(120).max(100_000).optional(),
  /** base64 PDF, when the client uploaded a file. */
  resumePdf: z.string().min(100).optional(),
  filename: z.string().max(200).optional(),
});

agentsRouter.post(
  "/resume/review",
  uploadLimiter,
  asyncHandler(async (req, res) => {
    const authed = requireAuth(req);
    const input = parseBody(req, resumeSchema);
    if (!input.resumeText && !input.resumePdf) {
      throw badRequest("Provide resumeText or a base64 resumePdf");
    }

    let storageKey: string | null = null;
    if (input.resumePdf) {
      const bytes = Buffer.from(input.resumePdf, "base64");
      if (bytes.subarray(0, 4).toString("latin1") !== "%PDF") {
        throw badRequest("The uploaded file is not a PDF");
      }
      storageKey = `resumes/${authed.userId}/${newId()}.pdf`;
      await storage().put(storageKey, bytes, "application/pdf");
    }

    const jobId = await enqueue(
      authed.userId,
      "resume_review",
      {
        targetCompany: input.targetCompany,
        jobDescription: input.jobDescription ?? "",
        resumeText: input.resumeText ?? null,
        resumePdf: input.resumePdf ?? null,
        storageKey,
      },
      String(res.req.headers["x-request-id"] ?? "")
    );
    accepted(res, jobId, "resume_review");
  })
);

// ------------------------------------------------------------- weak areas ----

agentsRouter.get(
  "/weak-areas",
  asyncHandler(async (req, res) => {
    const authed = requireAuth(req);
    const { limit } = parseQuery(req, z.object({ limit: z.coerce.number().int().min(1).max(50).default(20) }));
    const areas = await store.weakAreas(authed.userId, limit);
    res.json({ weakAreas: areas });
  })
);
