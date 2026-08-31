import { Router } from "express";
import { asyncHandler } from "../lib/asyncHandler.js";
import { AgentClient } from "../lib/agentClient.js";
import { config, configIssues } from "../config.js";
import { getBoundPrisma } from "../db/store.js";

export const healthRouter = Router();

healthRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const cfg = config();
    const deep = req.query.deep === "1";
    const checks: Record<string, string> = { database: cfg.databaseUrl ? "configured" : "missing" };

    if (deep) {
      checks.database = getBoundPrisma() ? "connected" : "not_connected";
      try {
        const agent = new AgentClient();
        const result = await agent.post<unknown>({ path: "/../health", body: {}, timeoutMs: 5000 });
        checks.agentService = result ? "reachable" : "unreachable";
      } catch {
        checks.agentService = "unreachable";
      }
    }

    const issues = configIssues();
    const ok = Boolean(cfg.databaseUrl);
    res.status(ok ? 200 : 503).json({
      service: "backend",
      status: ok ? "ok" : "degraded",
      environment: cfg.env,
      version: "0.1.0",
      llmMode: cfg.llmMode,
      checks,
      issues,
    });
  })
);
