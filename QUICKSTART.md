# PrepCrew — run it locally

## Fastest path (Docker)

```bash
cp .env.example .env
# add GROQ_API_KEY, or set LLM_MODE=mock to run without a key
docker compose up --build
```

Open http://localhost:5173.

## Without Docker

You need PostgreSQL 15+ and Redis 7 running, then:

```bash
./setup.sh
```

Or by hand:

```bash
# 1. agent service
cd agent-service
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
export DATABASE_URL="postgresql://postgres:postgres@localhost:5432/prepcrew"
export LLM_MODE=mock          # or live, with GROQ_API_KEY exported
uvicorn app.main:app --host 0.0.0.0 --port 8100

# 2. backend
cd backend
npm install
npx prisma generate
npx prisma migrate deploy
export DATABASE_URL="postgresql://postgres:postgres@localhost:5432/prepcrew"
export REDIS_URL="redis://localhost:6379"
npm run dev

# 3. frontend
cd frontend
npm install
npm run dev
```

## Check it is alive

```bash
curl localhost:8100/health          # agent service
curl localhost:4000/api/v1/health   # backend
curl localhost:5173/api/v1/health   # through the frontend proxy
```

## Run the tests

```bash
cd agent-service && source .venv/bin/activate && pytest    # 87 tests
cd backend && npm test                                     # 17 tests
```

The Python tests need a reachable PostgreSQL; they create their own
`prepcrew_test` database using `TEST_ADMIN_DSN` from `.env`.

## Two things to know

**`LLM_MODE=mock`** returns deterministic local responses so you can run the
whole stack without an API key. Set `LLM_MODE=live` and export `GROQ_API_KEY`
for real inference.

**`prisma migrate deploy`** needs network access the first time — Prisma
downloads its engine binaries from `binaries.prisma.sh`. If that is blocked,
apply `backend/prisma/migrations/20260831000000_init/migration.sql` directly
with `psql` instead; it is the same DDL.
