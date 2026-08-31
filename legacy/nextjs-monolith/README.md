# 🤖 PrepCrew

**A multi-agent placement preparation coach.** Four specialised AI agents — a Diagnostician, a Drill Sergeant, an Interviewer and a Resume Reviewer — that share one persistent memory of your weak areas and work on you together, instead of one flat chatbot that forgets everything between sessions.

All inference runs on **[Groq](https://console.groq.com)**. One API key, one provider, no other model dependency.

---

## The crew

| Agent | Job | Reads shared memory | Writes shared memory |
|---|---|---|---|
| 🔬 **Diagnostician** | Folds every graded drill into your weak-area profile and writes a diagnosis | ✅ full profile | ✅ |
| ⚡ **Drill Sergeant** | Auto-selects your weakest subtopic and generates fresh MCQs at a difficulty matched to how weak it is | ✅ weakest area | — |
| 🎯 **Interviewer** | Runs a multi-turn mock round, primed to probe the areas the Diagnostician flagged | ✅ top 3 weak areas | — |
| 📄 **Resume Reviewer** | Scores your resume against a company/JD and flags claims in areas it knows are shaky | ✅ top 3 weak areas | — |

The shared memory is the `weak_areas` table: one row per (user, subtopic) with an attempt count and an exponentially-weighted weakness score. That is what makes this a crew rather than four separate tools — get a DP question wrong today and the Drill Sergeant targets DP next session while the Interviewer quietly probes it during your mock.

---

## Quick start

### Option A — zero infrastructure (file-backed store)

```bash
npm install
cp .env.example .env          # then put your Groq key in GROQ_API_KEY
npm run dev                   # http://localhost:3000
```

With no `DATABASE_URL`, the app persists to a JSON file under `.data/`. Everything works — it is just single-instance.

### Option B — Postgres

```bash
docker compose up db -d
export DATABASE_URL=postgresql://prepcrew:prepcrew@127.0.0.1:5432/prepcrew
npm run db:migrate            # applies drizzle/
npm run dev
```

### Option C — the whole stack in containers

```bash
export GROQ_API_KEY=gsk_...
export AUTH_SECRET=$(openssl rand -hex 32)
docker compose up --build
```

Compose brings up Postgres, runs the migrations in a one-shot container, then starts the app on port 3000.

---

## Configuration

Everything is read once in [`src/lib/env.ts`](src/lib/env.ts) and validated. See [`.env.example`](.env.example) for the annotated list.

| Variable | Required | Default | Notes |
|---|---|---|---|
| `GROQ_API_KEY` | **yes** | — | Must start with `gsk_`. Without it every agent endpoint returns `503`. |
| `GROQ_MODEL` | no | `llama-3.3-70b-versatile` | Reasoning-heavy work: interviews, diagnosis, resume review. |
| `GROQ_FAST_MODEL` | no | `llama-3.1-8b-instant` | High-volume work: drill question generation. |
| `GROQ_BASE_URL` | no | `https://api.groq.com` | **Root only** — `groq-sdk` appends `/openai/v1` itself. |
| `DATABASE_URL` | no | — | Unset ⇒ file store in `DATA_DIR`. |
| `AUTH_SECRET` | **in prod** | dev fallback | Signs session cookies. `openssl rand -hex 32`. |
| `RATE_LIMIT_MAX` | no | `20` | Per client IP, per agent endpoint, per window. |
| `LLM_MAX_RETRIES` | no | `2` | Retries on 429/5xx. |

`GET /api/health` reports exactly what is misconfigured, and `GET /api/health?deep=1` makes a one-token Groq call so you can tell "no key" apart from "key rejected" apart from "all good".

---

## Architecture

```
src/
  app/api/            thin, validated HTTP handlers — no business logic
  lib/
    agents/           the four agents (drill, diagnostician, interviewer, resume)
    store/            DataStore interface + Postgres (Drizzle) and file implementations
    llm.ts            the only file that knows about Groq
    validation.ts     one zod schema per endpoint
    auth.ts           HMAC-signed session cookies
    ratelimit.ts      per-IP sliding window for LLM endpoints
    errors.ts         AppError + a route wrapper with a consistent error shape
    scoring.ts        pure weakness/grading maths
  proxy.ts            redirects visitors with no session away from the app pages
  db/schema.ts        the Postgres schema; drizzle/ holds the committed migrations
tests/                138 tests, including end-to-end tests of the real route handlers
```

Design decisions worth knowing about:

- **Routes never touch the ORM.** They validate, resolve the caller, and call an agent. This is what makes the agents testable and lets the same code run on Postgres or on a JSON file.
- **Grading is always server-side.** A client submits option letters; the correct answers come from the stored session, so a payload cannot improve a score.
- **Authorisation is per record.** The user id comes from a signed cookie, and every session lookup is checked against it — one student cannot read another's profile by editing an id.
- **Model output is never trusted.** JSON is recovered from fences and prose, options are repaired by letter, out-of-range scores are clamped, and anything unusable is dropped rather than shown to the student.
- **One error shape.** Every failure returns `{ error: { message, code, details? } }` with no stack traces, and the UI shows that message verbatim.

---

## Development

```bash
npm run dev          # dev server on 0.0.0.0:3000
npm run lint         # eslint
npm run typecheck    # tsc --noEmit
npm run test         # vitest
npm run check        # lint + typecheck + test + build
```

```bash
npm run db:generate  # create a migration after editing src/db/schema.ts
npm run db:migrate   # apply migrations
npm run db:push      # push the schema without generating (dev only)
npm run db:studio    # browse the data
```

### How the tests verify things without a live Groq key

`tests/helpers/groq-stub.ts` is a local HTTP server that speaks the Groq chat-completions protocol. Tests point `GROQ_BASE_URL` at it, so the **real `groq-sdk`** runs — auth header, request body, response parsing, retry and error mapping are all exercised. Only the model is faked. `tests/routes.test.ts` then drives the actual Next.js route handlers through a complete student journey (sign up → drill → submit → diagnose → dashboard → interview → resume), asserting that the agents hand memory to each other.

---

## Continuous integration

`ci/ci.yml` holds the pipeline (lint → typecheck → test → build, plus a job
that applies the migrations to a real Postgres and fails if `drizzle/` has
drifted from the schema).

It lives outside `.github/workflows/` because an automated push cannot create
workflow files. Enable it once with:

```bash
mkdir -p .github/workflows && git mv ci/ci.yml .github/workflows/ci.yml
```

---

## Deployment

**Docker** — the image is a `output: "standalone"` Next build running as a non-root user, with a healthcheck on `/api/health`:

```bash
docker build -t prepcrew .
docker run -p 3000:3000 \
  -e GROQ_API_KEY=$GROQ_API_KEY \
  -e AUTH_SECRET=$(openssl rand -hex 32) \
  -e DATABASE_URL=$DATABASE_URL \
  prepcrew
```

**Vercel** — set `GROQ_API_KEY`, `AUTH_SECRET` and `DATABASE_URL` (e.g. Neon or Supabase). Leave `DATABASE_URL` unset only for a throwaway demo; the file store does not persist across serverless invocations.

**Any Node host** — `npm run build && npm run start`, then `npm run db:migrate` once against your database.

Before going live:

1. Set a real `AUTH_SECRET` — the app warns in `/api/health` if it is still the dev fallback.
2. Set `DATABASE_URL`.
3. Keep `RATE_LIMIT_ENABLED=true`; Groq's free tier is roughly 30 requests/minute, and the limiter is what stops one client from exhausting it for everyone.
4. Never commit `.env`. It is git-ignored; `.env.example` is the committed template.

---

## Known limitations

- **No password auth.** Identity is email-only, by design for a demo. Adding passwords or OAuth means extending `src/lib/auth.ts`; nothing else needs to change.
- **The rate limiter is per instance.** Swap in Redis behind the same interface in `src/lib/ratelimit.ts` for multi-instance deployments.
- **Resume input is text.** `.txt`/`.md` upload works; for a PDF, copy the text out. PDF parsing is deliberately not bundled.

---

## Security note

API keys belong in your environment, not in the repository. If a key has ever been pasted into a chat, an issue, or a commit, rotate it at <https://console.groq.com/keys> — treat it as compromised.
