/**
 * PrepCrew backend entry point.
 *
 * Step 1 scaffold: the API boots, mounts versioned routes under /api/v1, and
 * reports its configuration honestly. Auth, Prisma, the job queue and the
 * agent client arrive in later steps.
 */

import cors from "cors";
import express from "express";
import helmet from "helmet";
import pino from "pino";
import { pinoHttp } from "pino-http";
import { randomUUID } from "node:crypto";

import { config, configIssues } from "./config.js";

const cfg = config();

export const logger = pino({
  level: cfg.logLevel,
  // One JSON line per event, with the request id attached, so a single agent
  // run can be traced across backend -> queue -> agent service.
  base: { service: "backend" },
});

export function createApp() {
  const app = express();

  app.disable("x-powered-by");
  app.use(helmet());
  app.use(cors({ origin: cfg.corsOrigins, credentials: true }));
  app.use(express.json({ limit: "2mb" }));

  app.use(
    pinoHttp({
      logger,
      genReqId: (req, res) => {
        const existing = req.headers["x-request-id"];
        const id = typeof existing === "string" && existing ? existing : randomUUID();
        res.setHeader("x-request-id", id);
        return id;
      },
      autoLogging: { ignore: (req) => req.url === "/api/v1/health" },
    })
  );

  app.get("/api/v1/health", (_req, res) => {
    const issues = configIssues();
    const ok = Boolean(cfg.databaseUrl);
    res.status(ok ? 200 : 503).json({
      service: "backend",
      status: ok ? "ok" : "degraded",
      environment: cfg.env,
      version: "0.1.0",
      llmMode: cfg.llmMode,
      issues,
    });
  });

  app.get("/api/v1", (_req, res) => {
    res.json({
      name: "PrepCrew API",
      version: "v1",
      endpoints: {
        health: "/api/v1/health",
        docs: "/api/v1/docs",
      },
    });
  });

  // Consistent 404 shape — the same envelope every error uses.
  app.use((_req, res) => {
    res.status(404).json({ error: { message: "Not found", code: "not_found" } });
  });

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const message = err instanceof Error ? err.message : "Internal server error";
    logger.error({ err }, "unhandled error");
    res.status(500).json({ error: { message: "Internal server error", code: "internal_error" } });
    void message;
  });

  return app;
}

const app = createApp();

app.listen(cfg.port, "0.0.0.0", () => {
  logger.info({ port: cfg.port, env: cfg.env }, "backend listening");
  for (const issue of configIssues()) logger.warn({ issue }, "configuration");
});
