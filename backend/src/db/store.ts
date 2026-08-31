/**
 * Data access. Every query in the backend goes through here, so routes never
 * build a Prisma call inline and tests can substitute the whole layer.
 */
import { getPrisma, type PrismaLike } from "./prisma.js";

export interface NewUser {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  targetCompanies: string[];
}

export interface UserRow {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  targetCompanies: string[];
  createdAt: Date;
}

export interface QuizAnswerInput {
  questionId: string;
  givenIndex: number | null;
  givenText: string | null;
  isCorrect: boolean;
}

export interface SessionForGrading {
  id: string;
  userId: string;
  topic: string;
  status: string;
  questions: Array<{
    id: string;
    prompt: string;
    options: string[];
    correctIndex: number;
    explanation: string | null;
    difficulty: number;
    position: number;
  }>;
}

export class Store {
  constructor(private readonly db: PrismaLike | null = null) {}

  private get prisma(): PrismaLike {
    const instance = this.db;
    if (instance) return instance;
    // Lazily resolved so the module can be imported (and unit tested) before a
    // generated Prisma client exists.
    return require_prisma();
  }

  // -- users ---------------------------------------------------------------

  createUser(user: NewUser): Promise<UserRow> {
    return this.prisma.user.create({ data: user }) as unknown as Promise<UserRow>;
  }

  findUserByEmail(email: string): Promise<UserRow | null> {
    return this.prisma.user.findUnique({ where: { email } }) as Promise<UserRow | null>;
  }

  findUserById(id: string): Promise<UserRow | null> {
    return this.prisma.user.findUnique({ where: { id } }) as Promise<UserRow | null>;
  }

  // -- refresh tokens ------------------------------------------------------

  createRefreshToken(userId: string, tokenHash: string, expiresAt: Date): Promise<unknown> {
    return this.prisma.refreshToken.create({ data: { userId, tokenHash, expiresAt } });
  }

  findRefreshToken(tokenHash: string): Promise<Record<string, unknown> | null> {
    return this.prisma.refreshToken.findUnique({ where: { tokenHash } });
  }

  revokeRefreshToken(tokenHash: string): Promise<unknown> {
    return this.prisma.refreshToken.update({
      where: { tokenHash },
      data: { revokedAt: new Date() },
    });
  }

  revokeAllRefreshTokens(userId: string): Promise<unknown> {
    return this.prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  // -- quizzes -------------------------------------------------------------

  createQuizSession(data: {
    id: string;
    userId: string;
    topic: string;
    subtopic: string | null;
    difficulty: number;
    questions: Array<{
      id: string;
      prompt: string;
      options: string[];
      correctIndex: number;
      explanation: string | null;
      difficulty: number;
      position: number;
    }>;
  }): Promise<Record<string, unknown>> {
    return this.prisma.quizSession.create({
      data: {
        id: data.id,
        userId: data.userId,
        topic: data.topic,
        subtopic: data.subtopic,
        difficulty: data.difficulty,
        total: data.questions.length,
        questions: { create: data.questions },
      },
    });
  }

  findSessionForGrading(sessionId: string): Promise<SessionForGrading | null> {
    return this.prisma.quizSession.findUnique({
      where: { id: sessionId },
      include: { questions: { orderBy: { position: "asc" } } },
    }) as Promise<SessionForGrading | null>;
  }

  completeQuizSession(args: {
    sessionId: string;
    score: number;
    correct: number;
    total: number;
    answers: QuizAnswerInput[];
  }): Promise<Record<string, unknown>> {
    return this.prisma.quizSession.update({
      where: { id: args.sessionId },
      data: {
        status: "completed",
        score: args.score,
        correct: args.correct,
        total: args.total,
        completedAt: new Date(),
        questions: {
          update: args.answers.map((answer) => ({
            where: { id: answer.questionId },
            data: {
              answer: {
                create: {
                  givenIndex: answer.givenIndex,
                  givenText: answer.givenText,
                  isCorrect: answer.isCorrect,
                },
              },
            },
          })),
        },
      },
    });
  }

  /** Graded answers joined back to their questions — the Diagnostician's input. */
  quizAnswersForSession(
    sessionId: string
  ): Promise<Array<{ prompt: string; subtopic: string | null; givenText: string | null; correctIndex: number; isCorrect: boolean }>> {
    return this.prisma.quizSession
      .findUnique({
        where: { id: sessionId },
        include: {
          questions: { include: { answer: true }, orderBy: { position: "asc" } },
        },
      })
      .then((session) => {
        const row = session as unknown as {
          subtopic?: string | null;
          questions: Array<{
            prompt: string;
            correctIndex: number;
            answer: { givenText: string | null; isCorrect: boolean } | null;
          }>;
        } | null;
        if (!row) return [];
        return row.questions.map((question) => ({
          prompt: question.prompt,
          subtopic: row.subtopic ?? null,
          givenText: question.answer?.givenText ?? null,
          correctIndex: question.correctIndex,
          isCorrect: Boolean(question.answer?.isCorrect),
        }));
      });
  }

  markSessionDiagnosed(sessionId: string): Promise<Record<string, unknown>> {
    return this.prisma.quizSession.update({
      where: { id: sessionId },
      data: { diagnosedAt: new Date() },
    });
  }

  completedSessions(userId: string, take = 15): Promise<Record<string, unknown>[]> {
    return this.prisma.quizSession.findMany({
      where: { userId, status: "completed" },
      orderBy: { completedAt: "desc" },
      take,
    });
  }

  countQuizSessions(userId: string): Promise<{ total: number; completed: number }> {
    return Promise.all([
      this.prisma.quizSession.count({ where: { userId } }),
      this.prisma.quizSession.count({ where: { userId, status: "completed" } }),
    ]).then(([total, completed]) => ({ total, completed }));
  }

  averageQuizScore(userId: string): Promise<number | null> {
    return this.prisma.quizSession
      .aggregate({ where: { userId, status: "completed" }, _avg: { score: true } })
      .then((result) => result._avg.score);
  }

  // -- weak areas ----------------------------------------------------------

  weakAreas(userId: string, take = 20): Promise<Record<string, unknown>[]> {
    return this.prisma.weakArea.findMany({
      where: { userId },
      orderBy: [{ mastery: "asc" }, { samples: "desc" }],
      take,
    });
  }

  countWeakAreas(userId: string): Promise<number> {
    return this.prisma.weakArea.findMany({ where: { userId }, select: { id: true } }).then((rows) => rows.length);
  }

  markWeakAreaSeen(userId: string, topic: string, subtopic: string): Promise<unknown> {
    return this.prisma.weakArea.update({
      where: { userId_topic_subtopic: { userId, topic, subtopic } },
      data: { lastSeen: new Date() },
    });
  }

  // -- interviews ----------------------------------------------------------

  createInterviewSession(data: {
    id: string;
    userId: string;
    targetCompany: string;
    interviewType: string;
  }): Promise<Record<string, unknown>> {
    return this.prisma.interviewSession.create({ data });
  }

  findInterviewSession(id: string): Promise<Record<string, unknown> | null> {
    return this.prisma.interviewSession.findUnique({ where: { id } });
  }

  updateInterviewSession(id: string, data: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.prisma.interviewSession.update({ where: { id }, data });
  }

  appendExchanges(
    sessionId: string,
    exchanges: Array<{ role: "interviewer" | "candidate"; content: string; probedWeakArea?: boolean }>
  ): Promise<unknown> {
    return this.prisma.interviewExchange.createMany({
      data: exchanges.map((exchange) => ({ sessionId, ...exchange })),
    });
  }

  interviewTranscript(sessionId: string): Promise<Record<string, unknown>[]> {
    return this.prisma.interviewExchange.findMany({
      where: { sessionId },
      orderBy: { createdAt: "asc" },
    });
  }

  countInterviews(userId: string): Promise<{ total: number; completed: number }> {
    return Promise.all([
      this.prisma.interviewSession.count({ where: { userId } }),
      this.prisma.interviewSession.count({ where: { userId, status: "completed" } }),
    ]).then(([total, completed]) => ({ total, completed }));
  }

  averageInterviewScore(userId: string): Promise<number | null> {
    return this.prisma.interviewSession
      .aggregate({ where: { userId, status: "completed" }, _avg: { score: true } })
      .then((result) => result._avg.score);
  }

  recentInterviews(userId: string, take = 5): Promise<Record<string, unknown>[]> {
    return this.prisma.interviewSession.findMany({
      where: { userId },
      orderBy: { startedAt: "desc" },
      take,
    });
  }

  // -- resumes -------------------------------------------------------------

  createResumeReview(data: {
    id: string;
    userId: string;
    targetCompany: string;
    jobDescription: string | null;
    resumeText: string;
    storageKey: string | null;
    atsScore: number;
    feedback: unknown;
  }): Promise<Record<string, unknown>> {
    return this.prisma.resumeReview.create({ data });
  }

  findResumeReview(id: string): Promise<Record<string, unknown> | null> {
    return this.prisma.resumeReview.findFirst({ where: { id } });
  }

  countResumeReviews(userId: string): Promise<number> {
    return this.prisma.resumeReview.count({ where: { userId } });
  }

  bestAtsScore(userId: string): Promise<number | null> {
    return this.prisma.resumeReview
      .aggregate({ where: { userId }, _max: { atsScore: true } })
      .then((result) => result._max.atsScore);
  }

  // -- jobs ----------------------------------------------------------------

  createAgentJob(data: {
    id: string;
    userId: string;
    kind: string;
    input: unknown;
  }): Promise<Record<string, unknown>> {
    return this.prisma.agentJob.create({ data: { ...data, status: "queued" } });
  }

  findAgentJob(id: string): Promise<Record<string, unknown> | null> {
    return this.prisma.agentJob.findUnique({ where: { id } });
  }

  updateAgentJob(
    id: string,
    data: { status?: string; result?: unknown; error?: string | null; attempts?: number }
  ): Promise<Record<string, unknown>> {
    return this.prisma.agentJob.update({ where: { id }, data: { ...data, updatedAt: new Date() } });
  }
}

/**
 * Indirection kept in one place so `import { getPrisma }` at the top of this
 * module is not required for the file to load.
 */
let resolver: (() => PrismaLike) | null = null;
function require_prisma(): PrismaLike {
  if (!resolver) {
    // Synchronous access to an already-initialised client. Boot calls
    // `bindPrisma` after connecting, so by the time a request arrives this is set.
    throw new Error("Database is not initialised. Call bindPrisma() at startup.");
  }
  return resolver();
}

let bound: PrismaLike | null = null;
export function bindPrisma(client: PrismaLike): void {
  bound = client;
  resolver = () => client;
}
export function getBoundPrisma(): PrismaLike | null {
  return bound;
}

export const store = new Store();
