import { api } from "./client";

export type JobStatus = "queued" | "active" | "completed" | "failed";

export interface Job<T = unknown> {
  id: string;
  kind: string;
  status: JobStatus;
  result: T | null;
  error: string | null;
  attempts: number;
  createdAt: string;
  updatedAt: string;
}

export interface Accepted {
  jobId: string;
  kind: string;
  status: JobStatus;
  pollUrl: string;
}

/**
 * Poll an agent job to completion.
 *
 * Agent runs take 5-30 seconds, so the API answers 202 and the client watches
 * the job. `onProgress` lets the UI show real state changes rather than an
 * indeterminate spinner for half a minute.
 */
export async function waitForJob<T>(
  accepted: Accepted,
  options: { onProgress?: (status: JobStatus) => void; timeoutMs?: number } = {}
): Promise<T> {
  const deadline = Date.now() + (options.timeoutMs ?? 180_000);
  let delay = 700;

  for (;;) {
    const job = await api<Job<T>>(`/api/v1/jobs/${accepted.jobId}`);
    options.onProgress?.(job.status);

    if (job.status === "completed" && job.result) return job.result;
    if (job.status === "failed") {
      throw new Error(job.error ?? "The agent failed to complete this task");
    }
    if (Date.now() > deadline) throw new Error("The agent took too long to respond");

    // Back off gently: the first result usually lands within a few seconds, and
    // hammering the endpoint while the model thinks helps nobody.
    await new Promise((resolve) => setTimeout(resolve, delay));
    delay = Math.min(delay * 1.4, 4000);
  }
}
