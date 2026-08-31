/**
 * In-memory Store double.
 *
 * Injected through the Store's constructor, which exists precisely so the HTTP
 * layer can be exercised without a generated Prisma client. Routes, validation,
 * auth and error shapes are all real here; only the persistence backend is
 * substituted.
 */
import { Store } from "../src/db/store.js";

export function createDouble() {
  const users = new Map<string, Record<string, unknown>>();
  const tokens = new Map<string, Record<string, unknown>>();
  const jobs = new Map<string, Record<string, unknown>>();
  const sessions = new Map<string, Record<string, unknown>>();
  const weakAreas: Record<string, unknown>[] = [];
  const queued: Array<Record<string, unknown>> = [];

  const double = {
    user: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = { ...data, createdAt: new Date() };
        users.set(String(row.id), row);
        return row;
      },
      findUnique: async ({ where }: { where: Record<string, string> }) => {
        if (where.email) return [...users.values()].find((u) => u.email === where.email) ?? null;
        return users.get(where.id) ?? null;
      },
      findFirst: async () => null,
      update: async () => ({}),
    },
    refreshToken: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        tokens.set(String(data.tokenHash), { ...data, revokedAt: null });
        return {};
      },
      findUnique: async ({ where }: { where: { tokenHash: string } }) => tokens.get(where.tokenHash) ?? null,
      update: async ({ where }: { where: { tokenHash: string } }) => {
        const row = tokens.get(where.tokenHash);
        if (row) row.revokedAt = new Date();
        return row ?? {};
      },
      updateMany: async () => ({}),
      deleteMany: async () => ({}),
    },
    quizSession: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = { ...data, status: "pending", score: null, startedAt: new Date() };
        sessions.set(String(data.id), row);
        return row;
      },
      findUnique: async ({ where, include }: { where: { id: string }; include?: unknown }) => {
        const row = sessions.get(where.id);
        if (!row) return null;
        return include ? { ...row, questions: row.questions ?? [] } : row ?? null;
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const row = sessions.get(where.id) ?? {};
        Object.assign(row, data);
        return row;
      },
      findMany: async () => [],
      count: async () => 0,
      aggregate: async () => ({ _avg: { score: null } }),
    },
    weakArea: {
      findMany: async () => weakAreas,
      findFirst: async () => null,
      update: async () => ({}),
    },
    interviewSession: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = { ...data, status: "active", exchanges: 0, startedAt: new Date() };
        sessions.set(String(data.id), row);
        return row;
      },
      findUnique: async ({ where }: { where: { id: string } }) => sessions.get(where.id) ?? null,
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) =>
        Object.assign(sessions.get(where.id) ?? {}, data),
      findMany: async () => [],
      count: async () => 0,
      aggregate: async () => ({ _avg: { score: null } }),
    },
    interviewExchange: {
      create: async () => ({}),
      createMany: async () => ({}),
      findMany: async () => [],
    },
    resumeReview: {
      create: async ({ data }: { data: Record<string, unknown> }) => data,
      findFirst: async () => null,
      findMany: async () => [],
      count: async () => 0,
      aggregate: async () => ({ _max: { atsScore: null } }),
    },
    agentJob: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = { ...data, createdAt: new Date(), updatedAt: new Date(), result: null, error: null, attempts: 0 };
        jobs.set(String(data.id), row);
        return row;
      },
      findUnique: async ({ where }: { where: { id: string } }) => jobs.get(where.id) ?? null,
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) =>
        Object.assign(jobs.get(where.id) ?? {}, data),
    },
    $connect: async () => undefined,
    $disconnect: async () => undefined,
  };

  return {
    store: new Store(double as never),
    prismaDouble: double,
    fixtures: { users, tokens, jobs, sessions, weakAreas, queued },
  };
}
