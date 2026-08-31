/** OpenAPI document. Hand-written so it stays reviewable in one file. */
export const openapi = {
  openapi: "3.0.3",
  info: {
    title: "PrepCrew API",
    version: "0.1.0",
    description:
      "Placement-preparation coach driven by four cooperating agents over shared memory.\n\n" +
      "Agent work is asynchronous: those endpoints return `202` with a `jobId`, and the " +
      "result is read from `GET /api/v1/jobs/{id}`.",
  },
  servers: [{ url: "/api/v1" }],
  components: {
    securitySchemes: { bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" } },
    schemas: {
      Error: {
        type: "object",
        properties: {
          error: {
            type: "object",
            properties: {
              message: { type: "string" },
              code: { type: "string" },
              details: { type: "object", nullable: true },
            },
            required: ["message", "code"],
          },
        },
      },
      Job: {
        type: "object",
        properties: {
          id: { type: "string" },
          kind: { type: "string" },
          status: { type: "string", enum: ["queued", "active", "completed", "failed"] },
          result: { type: "object", nullable: true },
          error: { type: "string", nullable: true },
        },
      },
    },
    responses: {
      BadRequest: { description: "Validation failed", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
      Unauthorised: { description: "Missing or invalid token", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
      RateLimited: { description: "Too many LLM requests", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
    },
  },
  security: [{ bearerAuth: [] }],
  paths: {
    "/auth/register": { post: { summary: "Create an account", tags: ["auth"], security: [], responses: { 201: { description: "Created" }, 409: { description: "Email taken" } } } },
    "/auth/login": { post: { summary: "Log in", tags: ["auth"], security: [], responses: { 200: { description: "Tokens issued" }, 401: { description: "Bad credentials" } } } },
    "/auth/refresh": { post: { summary: "Rotate a refresh token", tags: ["auth"], security: [], responses: { 200: { description: "New tokens" } } } },
    "/auth/logout": { post: { summary: "Revoke a refresh token", tags: ["auth"], responses: { 200: { description: "Revoked" } } } },
    "/auth/me": { get: { summary: "Current user", tags: ["auth"], responses: { 200: { description: "User" }, 401: { $ref: "#/components/responses/Unauthorised" } } } },
    "/drill": { post: { summary: "Generate practice questions from stored weak areas", tags: ["agents"], responses: { 202: { description: "Job queued" }, 429: { $ref: "#/components/responses/RateLimited" } } } },
    "/quiz/submit": { post: { summary: "Submit answers; graded server-side", tags: ["agents"], responses: { 200: { description: "Scored" }, 409: { description: "Already submitted" } } } },
    "/diagnosis": { post: { summary: "Diagnose weak areas from a graded quiz", tags: ["agents"], responses: { 202: { description: "Job queued" } } } },
    "/interview/start": { post: { summary: "Start a mock interview", tags: ["agents"], responses: { 202: { description: "Job queued" } } } },
    "/interview/message": { post: { summary: "Answer the interviewer", tags: ["agents"], responses: { 202: { description: "Job queued" } } } },
    "/resume/review": { post: { summary: "Review a resume PDF or text", tags: ["agents"], responses: { 202: { description: "Job queued" } } } },
    "/weak-areas": { get: { summary: "Stored weak areas", tags: ["agents"], responses: { 200: { description: "Weak areas" } } } },
    "/jobs/{id}": { get: { summary: "Poll an agent job", tags: ["jobs"], parameters: [{ in: "path", name: "id", required: true, schema: { type: "string" } }], responses: { 200: { description: "Job state" }, 404: { description: "No such job" } } } },
    "/dashboard": { get: { summary: "Dashboard aggregates", tags: ["dashboard"], responses: { 200: { description: "Stats, trends, weak areas" } } } },
    "/health": { get: { summary: "Service health", tags: ["ops"], security: [], responses: { 200: { description: "Healthy" }, 503: { description: "Degraded" } } } },
  },
};
