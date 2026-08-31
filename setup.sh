#!/usr/bin/env bash
# PrepCrew local setup: installs all three services and applies the schema.
set -euo pipefail

echo "==> PrepCrew setup"

if [ ! -f .env ]; then
  cp .env.example .env
  echo "    created .env from .env.example — edit it and add GROQ_API_KEY"
  echo "    (or set LLM_MODE=mock to run without a key)"
fi

echo "==> agent-service (Python)"
cd agent-service
python3 -m venv .venv
. .venv/bin/activate
pip install --upgrade pip -q
pip install -r requirements.txt -q
deactivate
cd ..

echo "==> backend (Node)"
cd backend
npm install --silent
npx prisma generate
echo "    run 'npx prisma migrate deploy' once PostgreSQL is reachable"
cd ..

echo "==> frontend (Node)"
cd frontend
npm install --silent
cd ..

cat <<'DONE'

Setup complete. Start the stack with:

    docker compose up --build          # everything, or

    # service 1
    cd agent-service && source .venv/bin/activate && uvicorn app.main:app --port 8100
    # service 2
    cd backend && npx prisma migrate deploy && npm run dev
    # service 3
    cd frontend && npm run dev

Then open http://localhost:5173
DONE
