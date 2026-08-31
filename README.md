# PrepCrew

A multi-agent AI crew that prepares you for campus placements. Four agents — a
Diagnostician, a Drill Sergeant, an Interviewer and a Resume Reviewer — share one
memory of how you perform, so what one learns changes what the others do next.

That shared memory is the product. A single prompt template that changes its
system message per screen is not a crew; it is four unrelated chatbots wearing a
trench coat. Here, the Diagnostician's output is genuinely what the Drill
Sergeant reads, and the Interviewer can reference a gap the Diagnostician found
three sessions ago.

---

## Architecture

```mermaid
flowchart LR
    subgraph browser[Browser]
        FE[React 19 + Vite + Tailwind 4<br/>port 5173]
    end

    subgraph node[Node / TypeScript]
        BE[Express 5 API<br/>/api/v1 — port 4000]
        W[BullMQ worker]
    end

    subgraph python[Python microservice]
        AS[FastAPI Agent Service<br/>port 8100]
        G[LangGraph<br/>diagnose → drill]
        D[Diagnostician]
        DS[Drill Sergeant]
        IV[Interviewer]
        RR[Resume Reviewer]
        MS[MemoryStore]
        EMB[Embedder]
    end

    subgraph state[State]
        PG[(PostgreSQL 17<br/>Prisma schema)]
        FA[(FAISS index<br/>per user)]
        RD[(Redis 7)]
        ST[[Resume storage<br/>local disk / S3]]
    end

    GROQ[[Groq API]]

    FE -->|JSON| BE
    BE -->|enqueue| RD
    W -->|HTTP + request id| AS
    AS --> G
    G --> D
    G --> DS
    AS --> IV
    AS --> RR
    D --> MS
    DS --> MS
    IV --> MS
    RR -->|pypdf + rubric| RR
    MS --> EMB
    MS --> PG
    MS --> FA
    D & DS & IV & RR -->|chat completions| GROQ
    BE --> PG
    BE --> ST
    FE -.->|poll job status| BE
```

### Why three processes

**The agent service is Python, and it is separate.** FAISS has first-class
Python bindings and LangGraph is Python-first. Keeping orchestration out of the
Express process also means an agent that hangs or leaks memory cannot take down
the API that serves authentication. See
[ADR 0001](docs/adr/0001-agent-orchestration-framework.md).

**Every agent call is a queued job.** An agent run takes 5–30 seconds. Holding an
HTTP request open that long is how a service exhausts its connection pool, so
agent endpoints answer `202` with a `jobId` and the browser polls
`GET /api/v1/jobs/{id}`. The job is also mirrored into Postgres, so its state
survives a Redis flush and the browser needs no extra connection.

**The browser only ever talks to one origin.** Vite proxies `/api` in
development and nginx proxies it in production. Nothing in the frontend knows
where the backend lives, which is also what makes it work behind a tunnel.

## The four agents

| Agent | Input | Output | Writes to memory |
|---|---|---|---|
| **Diagnostician** | Graded quiz answers | 2–4 *specific* weak subtopics with evidence | weak areas (Postgres) |
| **Drill Sergeant** | Nothing — reads memory | Fresh questions at a difficulty set by recent accuracy | question history (Postgres **and** FAISS) |
| **Interviewer** | The candidate's last answer | A follow-up derived from it; occasionally probes a stored weak area | interview feedback + weakness update |
| **Resume Reviewer** | A PDF | ATS score from a rubric tool + quoted suggested edits | resume review |

**Specificity is enforced, not requested.** The Diagnostician's schema rejects a
subtopic that merely restates its topic — `"Dynamic Programming"` is not a
subtopic of `"Dynamic Programming"`. Weakness scores are computed arithmetically
from the answers; the model writes the explanation, never the number.

**Drill de-duplication is vector-based.** Every candidate question is embedded
and compared against the user's stored history *and* against the batch being
assembled. A reworded question is caught; two questions that merely share a
topic are not. Without shared memory this agent would happily re-ask last week's
question.

**The résumé tools really execute.** `extract_pdf_text` parses the upload with
pypdf and raises on a scan rather than scoring an empty document as "poor".
`score_resume` computes the ATS score from a weighted rubric — deterministic,
same input same score, every component returned. The model only writes prose
about a score the rubric already produced, and every quote it produces is
checked against the document; ungrounded comments are dropped.

## Shared memory

```
MemoryStore
├── store_weak_area()        → EMA update in Postgres
├── get_weak_areas()         → weakest first
├── store_question_history() → Postgres row + FAISS vector
├── get_similar_questions()  → FAISS cosine search
├── store_interview_feedback() → feedback row + weakness update
├── similarity(a, b)         → pairwise, for in-batch de-dup
└── rebuild_index()          → re-embed from Postgres
```

No agent imports `faiss` and no agent writes SQL. That is what lets the vector
backend be swapped, re-versioned or rebuilt without touching agent logic.

**Index versioning.** Each user's index is `index.faiss` + `meta.json` under
`FAISS_DATA_DIR/{userId}/`. The manifest records the embedder id that produced
the vectors. When the configured embedder differs, the index is not trusted — it
is rebuilt from `question_history`, which stores every prompt as text precisely
so this is always possible. A vector is a derived artefact; the row is the
source of truth. Writes go to a temp file and are renamed into place, so a crash
cannot leave a half-written index.

## Quick start

### With Docker

```bash
cp .env.example .env
# fill in GROQ_API_KEY, JWT_ACCESS_SECRET, JWT_REFRESH_SECRET
docker compose up --build
```

Open http://localhost:5173. Compose starts Postgres and Redis, runs Prisma
migrations as a one-shot job, then the agent service, backend and frontend. It
refuses to start without `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET`.

### Without Docker

```bash
# 1. Python agent service
cd agent-service
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
export DATABASE_URL="postgresql://postgres:postgres@localhost:5432/prepcrew"
export LLM_MODE=mock          # or live, with GROQ_API_KEY set
uvicorn app.main:app --host 0.0.0.0 --port 8100

# 2. Backend
cd ../backend
npm install
npx prisma generate
npx prisma migrate deploy
export DATABASE_URL REDIS_URL=redis://localhost:6379
npm run dev

# 3. Frontend
cd ../frontend
npm install
npm run dev
```

### Is it alive?

```bash
curl localhost:8100/health          # agent service
curl localhost:4000/api/v1/health   # backend
curl localhost:5173/api/v1/health   # through the frontend proxy
```

Health endpoints report honest degradation. Missing keys, an unset database URL
and mock mode all appear in an `issues` array rather than hiding behind a `200`.

### Tests

```bash
cd agent-service && pytest          # 87 tests: agents, memory, FAISS, rubric, handoff
cd backend       && npm test        # 17 tests: auth, validation, error shape, async jobs
cd frontend      && npm run build   # typecheck + production bundle
```

The Python suite runs against **real PostgreSQL and real FAISS**; only the LLM
is substituted, and it is substituted with the deterministic provider the app
itself ships rather than a bespoke fake.

## Configuration

Everything lives in `.env` — see [`.env.example`](.env.example). Nothing reads
`process.env` or `os.environ` outside a single config module per service.

**LLM mode.** `LLM_MODE=live` uses Groq and requires `GROQ_API_KEY`.
`LLM_MODE=mock` returns deterministic local responses so the stack runs offline.
Mock mode is refused in production unless `ALLOW_MOCK_LLM_IN_PRODUCTION=true`,
and every health endpoint reports when it is active.

**Embeddings.** Groq offers no embeddings endpoint, so the default is a local,
deterministic hashed-n-gram embedder (dim 256) behind the same `MemoryStore`
interface. It is genuinely useful for de-duplication and needs no model weights.
Swapping in a trained model is a config change plus an index rebuild. See
[ADR 0002](docs/adr/0002-embedding-provider.md).

**Production secrets.** Supply `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`,
`GROQ_API_KEY` and the S3 credentials from a secrets manager (AWS Secrets
Manager, GCP Secret Manager, Doppler, GitHub Actions secrets) as environment
variables. Never commit them; never bake them into an image.
`openssl rand -hex 32` generates a suitable value. Compose enforces this for the
JWT secrets with `${VAR:?}`.

**Storage.** `STORAGE_DRIVER=local` writes resume PDFs under `STORAGE_LOCAL_DIR`.
`STORAGE_DRIVER=s3` uses any S3-compatible endpoint (AWS S3, MinIO, R2, B2) via
`S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY`, `S3_SECRET_KEY` and optionally
`S3_ENDPOINT`.

## API

Versioned under `/api/v1`, documented live at `/api/v1/docs` (Swagger) and
`/api/v1/openapi.json`. Every endpoint validates with zod and every error uses
one envelope:

```json
{ "error": { "message": "...", "code": "validation_error", "details": [] } }
```

| Method | Path | Notes |
|---|---|---|
| POST | `/auth/register` · `/auth/login` | Returns access + refresh tokens |
| POST | `/auth/refresh` | Rotates the refresh token |
| POST | `/auth/logout` · GET `/auth/me` | |
| POST | `/drill` | `202` + jobId |
| POST | `/quiz/submit` | Graded **server-side**; returns the score |
| POST | `/diagnosis` | `202` + jobId |
| POST | `/interview/start` · `/interview/message` | `202` + jobId |
| POST | `/resume/review` | `202` + jobId |
| GET | `/weak-areas` · `/dashboard` · `/jobs/{id}` | |

Identity always comes from the token, never from the request body, and every
record is checked against the caller. LLM-backed endpoints are rate limited per
user; Groq's free tier is roughly 30 requests/minute.

Every log line carries a request id, accepted from the client, forwarded to the
agent service, and echoed on the response — so one user action can be traced
across HTTP → queue → agent → memory writes.

## Repository layout

```
frontend/         React 19 + Vite 7 + Tailwind 4
backend/          Express 5 + TypeScript + Prisma + BullMQ
agent-service/    Python FastAPI + LangGraph + FAISS
docs/adr/         Architecture decision records
legacy/nextjs-monolith/   The previous single-service implementation, frozen
```

`legacy/` is the previous implementation, kept as the porting source. Its
scoring maths, answer-normalisation and API contract were carried over into this
codebase; it is scheduled for deletion.

## What is verified, and what is not

Stated plainly, because an unverified claim is worse than an admitted gap:

- **Verified here:** 87 agent-service tests against real PostgreSQL 16 and real
  FAISS; 17 backend tests over the real Express app; the committed migration SQL
  applied to a real database (11 tables, 5 enums, 28 indexes, 10 foreign keys);
  production builds of both TypeScript projects; all three services booted
  together with the frontend reaching the backend through its proxy.
- **Not verified here:** `docker compose up` — the sandbox has no Docker binary,
  so the compose file is validated as YAML with its volume graph and startup
  ordering checked, but has never been run. Prisma's engine CDN is unreachable
  from the sandbox, so `prisma migrate deploy` and the generated client have not
  been executed; the schema was verified by applying its committed SQL to real
  Postgres instead. And no live Groq call has been made — `api.groq.com` is
  unreachable here, so everything ran in `LLM_MODE=mock`.

## Delivery notes

Agent logic is a plain class per agent; LangGraph orchestrates where a graph
earns its place — the Diagnostician → Drill Sergeant handoff, expressed as a
`StateGraph` whose drill node receives no topic argument, because the only way
it can produce a relevant drill is by reading what the previous node wrote to
memory. `tests/test_handoff.py` covers that path.
