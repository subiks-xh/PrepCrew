import { NextRequest, NextResponse } from "next/server";
import { route } from "@/lib/errors";
import { config, configIssues } from "@/lib/env";
import { isGroqConfigured, pingGroq } from "@/lib/llm";
import { getStore } from "@/lib/store";

export const dynamic = "force-dynamic";

/**
 * Liveness/readiness probe.
 *
 * `GET /api/health` is cheap and never calls the model provider.
 * `GET /api/health?deep=1` additionally makes a one-token Groq call, which is
 * what you want when debugging "the agents stopped working".
 */
export const GET = route(async (req: NextRequest) => {
  const cfg = config();
  const store = getStore();
  const deep = new URL(req.url).searchParams.get("deep") === "1";

  const dbOk = await store.ping();

  const body: Record<string, unknown> = {
    status: dbOk ? "ok" : "degraded",
    timestamp: new Date().toISOString(),
    store: { kind: store.kind, connected: dbOk },
    llm: {
      provider: "groq",
      configured: isGroqConfigured(),
      model: cfg.model,
      fastModel: cfg.fastModel,
      baseUrl: cfg.groqBaseUrl,
    },
    issues: configIssues(),
    version: process.env.npm_package_version ?? "unknown",
  };

  if (deep) {
    body.llm = { ...(body.llm as object), ...(await pingGroq()) };
  }

  // 503 when the database is down so orchestrators can act on it.
  return NextResponse.json(body, { status: dbOk ? 200 : 503 });
});
