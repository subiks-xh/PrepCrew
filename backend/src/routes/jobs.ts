import { Router } from "express";
import { z } from "zod";
import { asyncHandler } from "../lib/asyncHandler.js";
import { store } from "../db/store.js";
import { forbidden, notFound } from "../lib/errors.js";
import { requireAuth } from "../lib/httpErrors.js";

export const jobsRouter = Router();

const params = z.object({ id: z.string().min(1).max(64) });

/**
 * Polling endpoint for async agent work.
 *
 * The queue is the source of truth for progress; the database row is what a
 * client reads, so job state survives a Redis flush and needs no extra
 * connection from the browser.
 */
jobsRouter.get(
  "/:id",
  asyncHandler(async (req, res) => {
    const authed = requireAuth(req);
    const parsed = params.safeParse(req.params);
    if (!parsed.success) throw notFound("No such job");
    const id = parsed.data.id;
    const job = await store.findAgentJob(id);
    if (!job) throw notFound("No such job");
    if (job.userId !== authed.userId) throw forbidden();

    res.json({
      job: {
        id: job.id,
        kind: job.kind,
        status: job.status,
        result: job.result ?? null,
        error: job.error ?? null,
        attempts: job.attempts,
        createdAt: job.createdAt,
        updatedAt: job.updatedAt,
      },
    });
  })
);
