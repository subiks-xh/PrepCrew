/**
 * PrepCrew backend entry point.
 *
 * Public API surface: auth, quiz, agent jobs, dashboard. Agent work is enqueued
 * to BullMQ rather than awaited, so no HTTP request is ever held open for the
 * 5-30 seconds an agent run takes.
 */
import cors from "cors";
import express from "express";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import swaggerUi from "swagger-ui-express";

import { config, configIssues } from "./config.js";
import { bindPrisma, store } from "./db/store.js";
import { getPrisma } from "./db/prisma.js";
import { ApiError } from "./lib/errors.js";
import { logger, newRequestId } from "./lib/logger.js";
import { authRouter } from "./routes/auth.js";
import { agentsRouter } from "./routes/agents.js";
import { dashboardRouter } from "./routes/dashboard.js";
import { healthRouter } from "./routes/health.js";
import { jobsRouter } from "./routes/jobs.js";
import { openapi } from "./openapi.js";
import { closeQueue, startWorker } from "./queue/index.js";
import { processJob } from "./queue/processor.js";

const cfg = config();

export function createApp() {
  const app = express();

  app.disable("x-powered-by");
  // Behind a proxy in production; without this, rate limits key on the proxy IP.
  app.set("trust proxy", 1);
  app.use(helmet());
  app.use(cors({ origin: cfg.corsOrigins, credentials: true }));
  app.use(express.json({ limit: "12mb" }));

  app.use(
    pinoHttp({
      logger,
      genReqId: (req, res) => {
        const id = newRequestId(req.headers["x-request-id"]);
        res.setHeader("x-request-id", id);
        return id;
      },
      autoLogging: { ignore: (req) => req.url === "/api/v1/health" },
    })
  );

  const api = express.Router();
  api.use("/auth", authRouter);
  api.use("/", agentsRouter);
  api.use("/jobs", jobsRouter);
  api.use("/dashboard", dashboardRouter);
  api.use("/health", healthRouter);

  api.get("/", (_req, res) => {
    res.json({
      name: "PrepCrew API",
      version: "v1",
      docs: "/api/v1/docs",
      endpoints: [
        "/auth/register", "/auth/login", "/auth/refresh", "/auth/logout", "/auth/me",
        "/drill", "/quiz/submit", "/diagnosis", "/interview/start", "/interview/message",
        "/resume/review", "/weak-areas", "/jobs/:id", "/dashboard", "/health",
      ],
    });
  });

  api.use("/docs", swaggerUi.serve, swaggerUi.setup(openapi, { customSiteTitle: "PrepCrew API" }));
  api.get("/openapi.json", (_req, res) => res.json(openapi));

  app.use("/api/v1", api);

  app.use((_req, res) => {
    res.status(404).json({ error: { message: "Not found", code: "not_found" } });
  });

  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (error instanceof ApiError) {
      logger.warn({ status: error.status, code: error.code }, "api.error");
      res.status(error.status).json({
        error: { message: error.message, code: error.code, ...(error.details ? { details: error.details } : {}) },
      });
      return;
    }
    if (error instanceof SyntaxError && "body" in error) {
      res.status(400).json({ error: { message: "Request body is not valid JSON", code: "invalid_json" } });
      return;
    }
    logger.error({ err: error }, "unhandled");
    res.status(500).json({ error: { message: "Internal server error", code: "internal_error" } });
  });

  return app;
}

async function main() {
  const app = createApp();

  // Fail the boot if the database cannot be reached: serving 500s from a
  // half-initialised process is worse than not starting.
  try {
    bindPrisma(await getPrisma());
    logger.info("database.connected");
  } catch (error) {
    logger.error({ error: (error as Error).message }, "database.connect_failed");
    throw error;
  }

  const worker = startWorker(processJob);
  logger.info("worker.started");

  for (const issue of configIssues()) logger.warn({ issue }, "configuration");

  const server = app.listen(cfg.port, "0.0.0.0", () => {
    logger.info({ port: cfg.port, env: cfg.env }, "backend listening");
  });

  const shutdown = async (signal: string) => {
    logger.info({ signal }, "shutting down");
    server.close();
    await worker.close();
    await closeQueue();
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

if (process.env.NODE_ENV !== "test") {
  void main().catch((error) => {
    logger.error({ error: (error as Error).message }, "fatal");
    process.exit(1);
  });
}

export { store };
