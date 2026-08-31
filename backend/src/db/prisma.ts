/**
 * Prisma client access.
 *
 * The generated client lives at src/generated/prisma and is produced by
 * `prisma generate` (git-ignored, like any build artefact). This module types
 * against the exact surface it uses rather than importing the generated types,
 * for one practical reason: the repository typechecks and its tests run before
 * anyone has generated a client. The real client satisfies this shape
 * structurally, and `assertPrismaShape` verifies that at boot.
 */

export interface PrismaLike {
  user: {
    create(args: unknown): Promise<Record<string, unknown>>;
    findUnique(args: unknown): Promise<Record<string, unknown> | null>;
    findFirst(args: unknown): Promise<Record<string, unknown> | null>;
    update(args: unknown): Promise<Record<string, unknown>>;
  };
  refreshToken: {
    create(args: unknown): Promise<Record<string, unknown>>;
    findUnique(args: unknown): Promise<Record<string, unknown> | null>;
    update(args: unknown): Promise<Record<string, unknown>>;
    updateMany(args: unknown): Promise<unknown>;
    deleteMany(args: unknown): Promise<unknown>;
  };
  quizSession: {
    create(args: unknown): Promise<Record<string, unknown>>;
    findUnique(args: unknown): Promise<Record<string, unknown> | null>;
    update(args: unknown): Promise<Record<string, unknown>>;
    findMany(args: unknown): Promise<Record<string, unknown>[]>;
    count(args: unknown): Promise<number>;
    aggregate(args: unknown): Promise<{ _avg: { score: number | null } }>;
  };
  weakArea: {
    findMany(args: unknown): Promise<Record<string, unknown>[]>;
    findFirst(args: unknown): Promise<Record<string, unknown> | null>;
    update(args: unknown): Promise<Record<string, unknown>>;
  };
  interviewSession: {
    create(args: unknown): Promise<Record<string, unknown>>;
    findUnique(args: unknown): Promise<Record<string, unknown> | null>;
    update(args: unknown): Promise<Record<string, unknown>>;
    findMany(args: unknown): Promise<Record<string, unknown>[]>;
    count(args: unknown): Promise<number>;
    aggregate(args: unknown): Promise<{ _avg: { score: number | null } }>;
  };
  interviewExchange: {
    create(args: unknown): Promise<Record<string, unknown>>;
    createMany(args: unknown): Promise<unknown>;
    findMany(args: unknown): Promise<Record<string, unknown>[]>;
  };
  resumeReview: {
    create(args: unknown): Promise<Record<string, unknown>>;
    findFirst(args: unknown): Promise<Record<string, unknown> | null>;
    findMany(args: unknown): Promise<Record<string, unknown>[]>;
    count(args: unknown): Promise<number>;
    aggregate(args: unknown): Promise<{ _max: { atsScore: number | null } }>;
  };
  agentJob: {
    create(args: unknown): Promise<Record<string, unknown>>;
    findUnique(args: unknown): Promise<Record<string, unknown> | null>;
    update(args: unknown): Promise<Record<string, unknown>>;
  };
  $connect(): Promise<void>;
  $disconnect(): Promise<void>;
}

let client: PrismaLike | null = null;

/**
 * Path is computed so TypeScript does not try to resolve it at compile time:
 * the generated client does not exist until `prisma generate` runs, and the
 * repository must still typecheck and test before that.
 */
const GENERATED_CLIENT = ["../generated/prisma/", "client.js"].join("");

export async function getPrisma(): Promise<PrismaLike> {
  if (client) return client;
  const mod = (await import(GENERATED_CLIENT)) as {
    PrismaClient: new (opts?: unknown) => PrismaLike;
  };
  client = new mod.PrismaClient();
  return client;
}

/** Injected by tests. */
export function setPrisma(next: PrismaLike | null): void {
  client = next;
}

export function hasPrisma(): boolean {
  return client !== null;
}
