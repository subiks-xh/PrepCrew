/**
 * BullMQ job queue.
 *
 * Every agent call goes through here. An agent can take 5-30 seconds, and
 * holding an HTTP request open that long is how you exhaust a connection pool,
 * so the API returns 202 with a job id and the client polls for the result.
 */
import { Queue, Worker, type Job } from "bullmq";
import { Redis } from "ioredis";
import { config } from "../config.js";
import { logger } from "../lib/logger.js";

export const QUEUE_NAME = "prepcrew-agents";

export interface JobData {
  jobId: string;
  userId: string;
  kind: string;
  requestId: string;
  payload: Record<string, unknown>;
}

let connection: Redis | null = null;
let queue: Queue<JobData> | null = null;

export function getRedisConnection(): Redis {
  if (!connection) {
    const url = config().redisUrl;
    if (!url) throw new Error("REDIS_URL is not set");
    connection = new Redis(url, { maxRetriesPerRequest: null, enableReadyCheck: true });
    connection.on("error", (error: Error) => logger.warn({ error: error.message }, "redis.error"));
  }
  return connection;
}

export function getQueue(): Queue<JobData> {
  if (!queue) queue = new Queue<JobData>(QUEUE_NAME, { connection: getRedisConnection() });
  return queue;
}

export type Processor = (data: JobData) => Promise<unknown>;

export function startWorker(processor: Processor): Worker<JobData> {
  const worker = new Worker<JobData>(
    QUEUE_NAME,
    async (job: Job<JobData>) => {
      const { requestId, userId, kind } = job.data;
      const startedAt = Date.now();
      logger.info({ requestId, userId, kind, attempt: job.attemptsMade + 1 }, "job.started");
      try {
        const result = await processor(job.data);
        logger.info({ requestId, kind, durationMs: Date.now() - startedAt }, "job.completed");
        return result;
      } catch (error) {
        logger.error(
          { requestId, kind, error: (error as Error).message, durationMs: Date.now() - startedAt },
          "job.failed"
        );
        throw error;
      }
    },
    {
      connection: getRedisConnection(),
      concurrency: config().queueConcurrency,
      limiter: { max: config().queueRateMax, duration: config().queueRateWindowMs },
    }
  );

  worker.on("failed", (job, error) => {
    logger.error({ jobId: job?.id, error: error.message }, "worker.job_failed");
  });
  worker.on("error", (error) => logger.error({ error: error.message }, "worker.error"));

  return worker;
}

export async function closeQueue(): Promise<void> {
  await queue?.close();
  queue = null;
  connection?.disconnect();
  connection = null;
}
