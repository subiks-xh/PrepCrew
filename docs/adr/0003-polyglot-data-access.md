# 0003 — Prisma owns the schema; Python reads it over asyncpg

**Status:** accepted · **Date:** 2026-08-31

## Context

The relational schema is specified as PostgreSQL + Prisma. Prisma is a Node
tool: it owns migrations and generates a typed client for TypeScript. But
`MemoryStore` — which must read and write weak areas, question history and
interview feedback — lives in the Python agent service, because that is where
the agents and FAISS live.

Two ways to resolve that:

1. Python calls back into the Node API for every read and write.
2. Python talks to the same tables directly.

## Decision

**Prisma owns the DDL; Python issues DML against the same tables over asyncpg.**

`backend/prisma/schema.prisma` is the single source of truth for tables and
columns, and Prisma generates the migrations the backend applies. The committed
migration SQL is what the Python side is written against. Table and column names
are therefore part of the contract between the two services, not an
implementation detail of either.

## Consequences

**Gains.** No network hop inside the memory layer — every agent turn would
otherwise cross a service boundary several times. No circular dependency
(backend → agent service → backend). No second source of truth for the schema.
The Python side is plain SQL, which is readable and testable without a
generated client present.

**Costs, and how they are contained.** Nothing stops the two sides drifting: a
renamed column breaks Python at runtime, not at compile time. Three mitigations:

- The migration SQL is committed, not generated on demand, so a schema change is
  a reviewable diff.
- The Python test suite provisions its database by applying that committed
  migration file. A schema that drifts fails the tests rather than surfacing in
  production.
- Datetime handling is pinned: Prisma maps `DateTime` to `timestamp(3)` and
  writes naive UTC, so the Python side does the same. Mixing offset-aware and
  naive values against those columns is an asyncpg error, and it is documented
  at the one helper that produces timestamps.

## Alternatives considered

- **Python calls the Node API.** Keeps Prisma as the only writer, but adds a
  hop per memory operation on the agent hot path and creates a circular
  dependency between the two services.
- **SQLAlchemy in Python with its own migrations.** Two migration histories
  against one database is how you get a schema nobody can describe.
- **Move MemoryStore into Node.** Would mean moving the agents with it, and the
  FAISS bindings are the reason the agent service is Python at all.
