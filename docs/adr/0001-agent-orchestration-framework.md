# ADR 0001 — Agent orchestration framework

- **Status:** Accepted
- **Date:** 2026-08-31
- **Deciders:** PrepCrew maintainers

## Context

PrepCrew's differentiator is not "an LLM answers questions". It is that four
agents share persistent memory and demonstrably build on each other: the
Diagnostician flags `DP: knapsack variants`, the Drill Sergeant's next question
set targets it, and the Interviewer probes it mid-conversation.

The orchestration layer must therefore make that handoff **explicit,
inspectable and testable** — a reviewer should be able to point at the exact
edge in the graph where weak-area state crosses from one agent to the next.

Requirements driving the choice:

1. Explicit, inspectable control flow between agents.
2. Persistent state across turns (a mock interview is 6–12 turns over minutes).
3. Per-node retries, timeouts and fallbacks for LLM calls.
4. Human-in-the-loop interrupts (the interview waits for the candidate).
5. Each agent unit-testable in isolation with a mocked model.

## Decision

**Use LangGraph** for the agent orchestration layer, inside a Python FastAPI
service.

## Rationale

**The handoff is the product, so it must be a first-class edge.** In LangGraph
the shared state is a typed object and each agent is a node that reads and
writes named keys. `Diagnostician → weak_areas → DrillSergeant` is a literal
edge in a graph you can render and assert on in a test. In CrewAI the same
handoff is an implicit consequence of task ordering and agent delegation, which
is exactly the kind of thing that silently degrades into "one prompt with
different wording" — the failure mode this project must avoid.

**Checkpointing solves the interview.** LangGraph persists graph state per
thread. A multi-turn interview is naturally a thread that suspends on an
interrupt and resumes with the candidate's answer. Building that on CrewAI
means hand-rolling conversation persistence.

**Per-node reliability.** Requirement 3 asks for retries and timeouts on every
external call. LangGraph nodes are ordinary async functions, so retry policy is
attached to the call site and is visible in the graph. CrewAI applies retry
semantics at the framework level, which is less controllable.

**Testability.** A node is `async (state) -> state`. It can be invoked directly
with a fabricated state dict and a stubbed model — no framework bootstrapping.
That is what makes "unit tests for each agent's core logic" cheap.

## Consequences

**Positive**

- The weak-area handoff is assertable: an integration test can drive the graph
  and check the Drill node received the Diagnostician's subtopics.
- State is typed and versionable; adding a fifth agent is adding a node.
- Deterministic replay for debugging agent runs.

**Negative**

- More boilerplate than CrewAI's declarative role/task style. A CrewAI version
  of a trivial agent is shorter.
- LangGraph's API has moved between releases; pin the version and revisit on
  upgrade.
- Python in the stack means two runtimes to operate. Accepted deliberately:
  FAISS and the LangGraph ecosystem are Python-native, and the spec calls for
  the orchestration layer to be a separate service.

## Alternatives considered

**CrewAI.** Faster to a first demo, and its role metaphor reads well in a
pitch. Rejected because the control flow between agents is implicit, which is
precisely the property this project needs to be able to prove. Also weaker
support for long-lived, interruptible threads.

**Hand-rolled orchestration.** Maximum control, no dependency churn. Rejected:
checkpointing, interrupts and graph visualisation are real work, and the spec
explicitly asks for LangGraph or CrewAI.

**Orchestrating from the Node backend.** Rejected: it would put FAISS and the
graph in the same process as the HTTP API, making agent runs block request
handling and coupling deployment of the two.

## Follow-ups

- ADR 0002 will cover the embedding strategy (Groq offers no embeddings API).
- ADR 0003 will cover the async job model (BullMQ) and how job state is exposed
  to the frontend.
