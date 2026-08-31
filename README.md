# PrepCrew

A multi-agent AI crew that prepares you for campus placements — technical drills,
diagnosis of weak areas, mock interviews, and résumé review, all sharing one memory
of how you perform.

> **Status: step 1 of 9 — project scaffold.**
> The four services are wired together and health-checked, but the agents themselves
> land in steps 3–6. This README grows as the system does; the full architecture
> document is written last, once the system is real rather than aspirational.

---

## Architecture at a glance

```mermaid
flowchart LR
    subgraph browser[Browser]
        FE[React + Vite + Tailwind<br/>port 5173]
    end

    subgraph core[Node / TypeScript]
        BE[Express API<br/>/api/v1 — port 4000]
        Q[BullMQ queue<br/>Redis 6379]
    end

    subgraph agents[Python microservice]
        AS[FastAPI Agent Service<br/>port 8100]
        ORCH[LangGraph orchestration]
        MS[MemoryStore]
    end

    subgraph data[State]
        PG[(PostgreSQL<br/>Prisma)]
        FA[(FAISS index)]
        RD[(Redis)]
        ST[[Resume storage<br/>local / S3]]
    end

    GROQ[[Groq LLM API]]

    FE -->|JSON over HTTP| BE
    BE -->|enqueue job| Q
    Q --> RD
    Q -->|dispatch| AS
    AS --> ORCH
    ORCH --> MS
    MS --> PG
    MS --> FA
    ORCH -->|chat completions| GROQ
    BE --> PG
    BE --> ST
    FE -.->|poll job status| BE
```

**Why a separate Python service?** FAISS has first-class Python bindings and the
LangGraph ecosystem is Python-first. Keeping orchestration out of the Express
process also means an agent that hangs or leaks cannot take down the API that
serves authentication and data. See [ADR 0001](docs/adr/0001-agent-orchestration-framework.md).

## Repository layout

| Path | What it is |
|---|---|
| `frontend/` | React 19 + Vite 7 + Tailwind 4. Talks only to same-origin `/api`. |
| `backend/` | Express 5 + TypeScript + Prisma + BullMQ. The single public API surface. |
| `agent-service/` | Python FastAPI + LangGraph + FAISS. Never exposed publicly. |
| `docs/adr/` | Architecture decision records. |
| `legacy/nextjs-monolith/` | The previous single-service implementation, kept as the porting source until the new stack replaces it. Frozen. |

## Running it

### With Docker (full stack)

```bash
cp .env.example .env
# fill in GROQ_API_KEY, JWT_ACCESS_SECRET, JWT_REFRESH_SECRET
docker compose up --build
```

Then open http://localhost:5173. `docker compose` starts Postgres, Redis, runs
Prisma migrations as a one-shot job, then the agent service, backend and frontend.

Compose refuses to start if `JWT_ACCESS_SECRET` or `JWT_REFRESH_SECRET` are unset —
those are required, not defaulted.

### Without Docker (native, for development)

```bash
# 1. Python agent service
cd agent-service
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --host 0.0.0.0 --port 8100

# 2. Node backend (needs PostgreSQL + Redis running)
cd ../backend
npm install
npx prisma migrate deploy
npm run dev

# 3. Frontend (proxies /api to the backend)
cd ../frontend
npm install
npm run dev
```

### Verifying it is alive

```bash
curl localhost:8100/health          # agent service
curl localhost:4000/api/v1/health   # backend
curl localhost:5173/api/v1/health   # through the frontend proxy
```

Each health endpoint reports honest degradation: missing keys, unset database URLs
and mock mode are surfaced in an `issues` array rather than hidden behind a `200`.

## Configuration

Every setting lives in `.env`; see [`.env.example`](.env.example) for the full list
with comments. Nothing reads `process.env` or `os.environ` outside a single
`config` module per service.

**LLM mode.** `LLM_MODE=live` uses Groq and requires `GROQ_API_KEY`.
`LLM_MODE=mock` returns deterministic local responses so the app runs without a
key — this is clearly reported by every health endpoint, and **it is refused in
production** unless `ALLOW_MOCK_LLM_IN_PRODUCTION=true`.

**Production secrets.** Supply `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` from a
secrets manager (AWS Secrets Manager, GCP Secret Manager, Doppler, GitHub Actions
secrets) as environment variables. Never commit them; never bake them into an
image. `openssl rand -hex 32` generates a suitable value.

## Delivery plan

| Step | Scope |
|---|---|
| 1 | Project scaffold, Docker, health endpoints, ADR 0001 |
| 2 | `MemoryStore` interface + Postgres schema + FAISS wrapper |
| 3 | Diagnostician agent |
| 4 | Drill Sergeant agent + Diagnostician→Drill handoff |
| 5 | Interviewer agent |
| 6 | Resume Reviewer agent + PDF parsing + storage |
| 7 | Frontend against the real endpoints |
| 8 | BullMQ job queue + live job status |
| 9 | README, architecture document, final tests |
