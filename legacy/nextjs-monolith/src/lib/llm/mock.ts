/**
 * Offline model backend used when `LLM_MODE=mock`.
 *
 * This exists so the whole product can be exercised — clicked through, demoed,
 * CI-tested, screenshot-recorded — with no API key and no outbound network.
 * It is NOT a model: the drill questions are hand-written, the diagnosis is
 * derived from the real numbers in the prompt, the interview follows a script,
 * and the resume score is a keyword-overlap heuristic.
 *
 * Everything is deliberately labelled as simulated. `/api/health` reports
 * `llm.mode: "mock"`, and the UI shows a banner while it is on.
 *
 * The agents are unchanged, so mock and live traffic take the identical code
 * path through `chat()` / `chatJson()` — the only difference is who answers.
 */

import type { ChatMessage } from "./types";

type Message = { role: string; content: string };

function asMessages(messages: ChatMessage[]): Message[] {
  return (messages as unknown as Message[]).filter((m) => typeof m?.content === "string");
}

function systemPrompt(messages: ChatMessage[]): string {
  return asMessages(messages).find((m) => m.role === "system")?.content ?? "";
}

function lastUserMessage(messages: ChatMessage[]): string {
  const users = asMessages(messages).filter((m) => m.role === "user");
  return users.at(-1)?.content ?? "";
}

function userTurnCount(messages: ChatMessage[]): number {
  return asMessages(messages).filter((m) => m.role === "user").length;
}

// ---------------------------------------------------------------------------
// Drill Sergeant
// ---------------------------------------------------------------------------

interface BankQuestion {
  question: string;
  options: string[];
  correct: number;
  explanation: string;
  subtopic: string;
  difficulty: "easy" | "medium" | "hard";
}

const QUESTION_BANK: Record<string, BankQuestion[]> = {
  "Dynamic Programming": [
    {
      question: "What is the worst-case time complexity of a brute-force 0/1 knapsack solution?",
      options: ["A. O(n)", "B. O(n log n)", "C. O(2^n)", "D. O(n^2)"],
      correct: 2,
      explanation: "Brute force enumerates every subset of the n items, giving 2^n possibilities.",
      subtopic: "Knapsack",
      difficulty: "easy",
    },
    {
      question: "Which property makes a problem suitable for dynamic programming?",
      options: ["A. Greedy choice only", "B. Overlapping subproblems and optimal substructure", "C. Constant memory", "D. Sorted input"],
      correct: 1,
      explanation: "DP applies when subproblems repeat and an optimal solution contains optimal subsolutions.",
      subtopic: "DP fundamentals",
      difficulty: "easy",
    },
    {
      question: "In top-down DP, what is memoisation?",
      options: ["A. Sorting the input", "B. Caching results of subproblems to avoid recomputation", "C. Pruning the recursion tree greedily", "D. Converting recursion to iteration"],
      correct: 1,
      explanation: "Memoisation stores each subproblem's result the first time it is computed.",
      subtopic: "Memoization",
      difficulty: "easy",
    },
    {
      question: "What is the space complexity of computing the nth Fibonacci number with a rolling two-variable approach?",
      options: ["A. O(n)", "B. O(log n)", "C. O(1)", "D. O(n^2)"],
      correct: 2,
      explanation: "Only the two previous values are needed, so constant space suffices.",
      subtopic: "Space optimisation",
      difficulty: "medium",
    },
    {
      question: "The longest common subsequence of two strings of length n uses a DP table of what size?",
      options: ["A. O(n)", "B. O(n log n)", "C. O(n^2)", "D. O(2^n)"],
      correct: 2,
      explanation: "The classic LCS table is (n+1) x (m+1), i.e. O(n^2) for equal lengths.",
      subtopic: "LCS",
      difficulty: "medium",
    },
  ],
  "SQL & Databases": [
    {
      question: "Which join returns all rows from the left table even when there is no match on the right?",
      options: ["A. INNER JOIN", "B. LEFT JOIN", "C. CROSS JOIN", "D. RIGHT JOIN"],
      correct: 1,
      explanation: "A LEFT JOIN keeps unmatched left rows and fills right columns with NULL.",
      subtopic: "Joins",
      difficulty: "easy",
    },
    {
      question: "Which clause filters rows AFTER aggregation?",
      options: ["A. WHERE", "B. HAVING", "C. ORDER BY", "D. GROUP BY"],
      correct: 1,
      explanation: "WHERE filters before grouping; HAVING filters the grouped result.",
      subtopic: "Aggregation",
      difficulty: "easy",
    },
    {
      question: "What does a composite index on (a, b) help most with?",
      options: ["A. Queries filtering only on b", "B. Queries filtering on a, or on a and b", "C. All UPDATEs", "D. Reducing table size on disk"],
      correct: 1,
      explanation: "The leftmost-prefix rule means the index serves queries on `a` or on `a` and `b`, not on `b` alone.",
      subtopic: "Indexing",
      difficulty: "medium",
    },
    {
      question: "Which normal form removes transitive dependencies?",
      options: ["A. 1NF", "B. 2NF", "C. 3NF", "D. BCNF"],
      correct: 2,
      explanation: "3NF requires every non-key attribute to depend directly on the key, not via another non-key attribute.",
      subtopic: "Normalisation",
      difficulty: "medium",
    },
    {
      question: "In an ACID transaction, what does Isolation guarantee?",
      options: ["A. Durability after a crash", "B. Concurrent transactions do not interfere", "C. All-or-nothing execution", "D. Only valid data is written"],
      correct: 1,
      explanation: "Isolation ensures concurrently executing transactions appear serialisable to each other.",
      subtopic: "Transactions",
      difficulty: "medium",
    },
  ],
  "Data Structures & Algorithms": [
    {
      question: "What is the average time complexity of a lookup in a balanced binary search tree?",
      options: ["A. O(1)", "B. O(log n)", "C. O(n)", "D. O(n log n)"],
      correct: 1,
      explanation: "Each comparison halves the remaining search space, giving O(log n).",
      subtopic: "Trees",
      difficulty: "easy",
    },
    {
      question: "Which data structure underlies a breadth-first search?",
      options: ["A. Stack", "B. Queue", "C. Heap", "D. Hash map"],
      correct: 1,
      explanation: "BFS explores level by level, which is exactly FIFO order.",
      subtopic: "Graph traversal",
      difficulty: "easy",
    },
    {
      question: "What is the worst-case time complexity of quicksort?",
      options: ["A. O(n log n)", "B. O(n)", "C. O(n^2)", "D. O(log n)"],
      correct: 2,
      explanation: "With consistently bad pivots (e.g. sorted input, first-element pivot) quicksort degrades to O(n^2).",
      subtopic: "Sorting",
      difficulty: "medium",
    },
    {
      question: "Which structure gives O(1) average insertion and lookup?",
      options: ["A. Sorted array", "B. Linked list", "C. Hash table", "D. Binary heap"],
      correct: 2,
      explanation: "A hash table buckets by key, giving constant average time for both operations.",
      subtopic: "Hashing",
      difficulty: "easy",
    },
    {
      question: "A min-heap is best suited to which operation?",
      options: ["A. Sorted iteration over all elements", "B. Repeatedly extracting the smallest element", "C. Fast range queries", "D. Constant-time membership tests"],
      correct: 1,
      explanation: "extract-min is O(log n), which is what priority queues and Dijkstra's algorithm need.",
      subtopic: "Heaps",
      difficulty: "medium",
    },
  ],
  "Operating Systems": [
    {
      question: "Which scheduling algorithm can cause starvation?",
      options: ["A. Round robin", "B. First come first served", "C. Priority scheduling", "D. None of these"],
      correct: 2,
      explanation: "Low-priority processes may never run if higher-priority ones keep arriving; ageing is the usual fix.",
      subtopic: "CPU scheduling",
      difficulty: "medium",
    },
    {
      question: "What is a deadlock?",
      options: ["A. A process waiting on I/O", "B. Processes waiting on each other in a cycle, none able to proceed", "C. A page fault storm", "D. A context switch storm"],
      correct: 1,
      explanation: "Deadlock needs mutual exclusion, hold-and-wait, no preemption and a circular wait.",
      subtopic: "Deadlock",
      difficulty: "easy",
    },
    {
      question: "Thrashing occurs when…",
      options: ["A. The CPU is idle", "B. The system spends more time paging than executing", "C. Too many processes are created", "D. The disk is fragmented"],
      correct: 1,
      explanation: "Thrashing is excessive paging activity that starves actual work.",
      subtopic: "Paging",
      difficulty: "medium",
    },
    {
      question: "Which is NOT one of the four Coffman conditions for deadlock?",
      options: ["A. Mutual exclusion", "B. Hold and wait", "C. Preemption", "D. Circular wait"],
      correct: 2,
      explanation: "The condition is *no* preemption. Allowing preemption breaks deadlock.",
      subtopic: "Deadlock",
      difficulty: "medium",
    },
  ],
  "Computer Networks": [
    {
      question: "Which protocol resolves an IP address to a MAC address?",
      options: ["A. DNS", "B. ARP", "C. ICMP", "D. DHCP"],
      correct: 1,
      explanation: "ARP maps a known IP to the hardware (MAC) address on the local link.",
      subtopic: "ARP",
      difficulty: "easy",
    },
    {
      question: "What does the TCP three-way handshake establish?",
      options: ["A. Encryption keys", "B. A reliable connection with synchronised sequence numbers", "C. A DNS record", "D. A routing path"],
      correct: 1,
      explanation: "SYN, SYN-ACK, ACK synchronise both sides' sequence numbers before data flows.",
      subtopic: "TCP",
      difficulty: "easy",
    },
    {
      question: "Which layer does a router primarily operate at?",
      options: ["A. Layer 2 (data link)", "B. Layer 3 (network)", "C. Layer 4 (transport)", "D. Layer 7 (application)"],
      correct: 1,
      explanation: "Routers forward packets using IP addresses, which is the network layer.",
      subtopic: "OSI model",
      difficulty: "easy",
    },
    {
      question: "What is the purpose of TCP's sliding window?",
      options: ["A. Encryption", "B. Flow control and pipelining", "C. Address resolution", "D. Routing"],
      correct: 1,
      explanation: "The window lets a sender transmit multiple segments before waiting, bounded by the receiver's buffer.",
      subtopic: "TCP",
      difficulty: "medium",
    },
  ],
  "OOPS Concepts": [
    {
      question: "Which principle hides internal state behind a public interface?",
      options: ["A. Inheritance", "B. Encapsulation", "C. Polymorphism", "D. Abstraction"],
      correct: 1,
      explanation: "Encapsulation bundles data with the methods that operate on it and restricts direct access.",
      subtopic: "Encapsulation",
      difficulty: "easy",
    },
    {
      question: "What is the diamond problem associated with?",
      options: ["A. Single inheritance", "B. Multiple inheritance", "C. Interfaces", "D. Generics"],
      correct: 1,
      explanation: "A class inheriting from two parents that share a grandparent can end up with ambiguous members.",
      subtopic: "Inheritance",
      difficulty: "medium",
    },
    {
      question: "Method overriding is an example of…",
      options: ["A. Compile-time polymorphism", "B. Runtime polymorphism", "C. Encapsulation", "D. Aggregation"],
      correct: 1,
      explanation: "The implementation is selected at runtime via the object's actual type.",
      subtopic: "Polymorphism",
      difficulty: "easy",
    },
    {
      question: "Which is true of an abstract class in Java?",
      options: ["A. It can be instantiated", "B. It may contain both abstract and concrete methods", "C. It cannot have constructors", "D. It cannot have fields"],
      correct: 1,
      explanation: "Abstract classes cannot be instantiated but can hold concrete methods, fields and constructors.",
      subtopic: "Abstraction",
      difficulty: "medium",
    },
  ],
  "Aptitude & Reasoning": [
    {
      question: "A train 150 m long passes a pole in 10 seconds. What is its speed?",
      options: ["A. 54 km/h", "B. 45 km/h", "C. 60 km/h", "D. 36 km/h"],
      correct: 0,
      explanation: "150 m / 10 s = 15 m/s, and 15 × 18/5 = 54 km/h.",
      subtopic: "Time, speed and distance",
      difficulty: "easy",
    },
    {
      question: "If 20 workers finish a job in 12 days, how long do 15 workers take at the same rate?",
      options: ["A. 14 days", "B. 16 days", "C. 18 days", "D. 15 days"],
      correct: 1,
      explanation: "Work = 20 × 12 = 240 worker-days, so 240 / 15 = 16 days.",
      subtopic: "Work and time",
      difficulty: "easy",
    },
    {
      question: "What is 15% of 240?",
      options: ["A. 24", "B. 30", "C. 36", "D. 42"],
      correct: 2,
      explanation: "240 × 0.15 = 36.",
      subtopic: "Percentages",
      difficulty: "easy",
    },
    {
      question: "A shopkeeper marks an item 40% above cost and then gives a 20% discount. What is the profit?",
      options: ["A. 12%", "B. 20%", "C. 8%", "D. 10%"],
      correct: 0,
      explanation: "1.4 × 0.8 = 1.12, i.e. a 12% profit on cost.",
      subtopic: "Profit and loss",
      difficulty: "medium",
    },
  ],
  "System Design": [
    {
      question: "What problem does a CDN primarily solve?",
      options: ["A. Database consistency", "B. Latency for geographically distributed users", "C. Authentication", "D. Schema migration"],
      correct: 1,
      explanation: "Caching static content near users cuts round-trip time and offloads the origin.",
      subtopic: "Caching",
      difficulty: "easy",
    },
    {
      question: "In the CAP theorem, which two do most large web systems choose?",
      options: ["A. Consistency and Availability", "B. Consistency and Partition tolerance", "C. Availability and Partition tolerance", "D. All three"],
      correct: 2,
      explanation: "Network partitions are unavoidable in distributed systems, so the real trade is consistency vs availability.",
      subtopic: "CAP theorem",
      difficulty: "medium",
    },
    {
      question: "What is the main benefit of horizontal scaling over vertical scaling?",
      options: ["A. Simpler code", "B. Near-unbounded capacity and fault tolerance", "C. Stronger consistency", "D. Lower latency per request"],
      correct: 1,
      explanation: "Adding machines scales further than a bigger box and removes the single point of failure.",
      subtopic: "Scaling",
      difficulty: "medium",
    },
  ],
  "JavaScript / Web": [
    {
      question: "What does the JavaScript event loop process first?",
      options: ["A. The macrotask queue", "B. The microtask queue", "C. The render queue", "D. The timer queue"],
      correct: 1,
      explanation: "Microtasks (promise callbacks, queueMicrotask) drain fully before the next macrotask runs.",
      subtopic: "Event loop",
      difficulty: "medium",
    },
    {
      question: "What is the difference between `let` and `var`?",
      options: ["A. None", "B. `let` is block-scoped and not hoisted for use", "C. `var` is block-scoped", "D. `let` is immutable"],
      correct: 1,
      explanation: "`let` is block-scoped and sits in a temporal dead zone until its declaration executes.",
      subtopic: "Scoping",
      difficulty: "easy",
    },
    {
      question: "What does a React `useEffect` cleanup function do?",
      options: ["A. Runs before every render", "B. Runs on unmount and before the effect re-runs", "C. Memoises the effect", "D. Cancels the render"],
      correct: 1,
      explanation: "Cleanup runs on unmount and before each subsequent run of the same effect.",
      subtopic: "React hooks",
      difficulty: "medium",
    },
    {
      question: "Which HTTP status means the resource was created?",
      options: ["A. 200", "B. 201", "C. 204", "D. 301"],
      correct: 1,
      explanation: "201 Created indicates a new resource resulted from the request.",
      subtopic: "HTTP",
      difficulty: "easy",
    },
  ],
  "Python Programming": [
    {
      question: "What is the output of `len({1, 2, 2, 3})` in Python?",
      options: ["A. 4", "B. 3", "C. 2", "D. TypeError"],
      correct: 1,
      explanation: "A set removes duplicates, leaving {1, 2, 3}.",
      subtopic: "Data types",
      difficulty: "easy",
    },
    {
      question: "Which is true of Python lists?",
      options: ["A. Immutable and fixed size", "B. Mutable, heterogeneous and dynamically sized", "C. Immutable but heterogeneous", "D. Homogeneous only"],
      correct: 1,
      explanation: "Lists are mutable sequences that can hold mixed types and grow at runtime.",
      subtopic: "Data types",
      difficulty: "easy",
    },
    {
      question: "What does the `__init__` method do?",
      options: ["A. Deletes the object", "B. Initialises a newly created instance", "C. Defines a class method", "D. Imports a module"],
      correct: 1,
      explanation: "`__init__` runs immediately after an instance is created to set up its state.",
      subtopic: "OOP in Python",
      difficulty: "easy",
    },
    {
      question: "What is a generator in Python?",
      options: ["A. A class that compiles code", "B. A function that yields values lazily", "C. A thread pool", "D. A decorator"],
      correct: 1,
      explanation: "Generators produce values on demand with `yield`, keeping memory flat for large streams.",
      subtopic: "Generators",
      difficulty: "medium",
    },
  ],
};

const GENERIC_BANK: BankQuestion[] = QUESTION_BANK["Data Structures & Algorithms"]!;

function bankFor(topic: string): BankQuestion[] {
  return QUESTION_BANK[topic] ?? GENERIC_BANK;
}

function shiftDifficulty(q: BankQuestion, want: string): BankQuestion["difficulty"] {
  const order: BankQuestion["difficulty"][] = ["easy", "medium", "hard"];
  const idx = order.indexOf(q.difficulty);
  const delta = want === "hard" ? 1 : want === "easy" ? -1 : 0;
  return order[Math.min(2, Math.max(0, idx + delta))]!;
}

function drillResponse(prompt: string, count: number): unknown {
  const topicMatch = prompt.match(/questions on\s+([^\n,.]+)/i);
  const topic = (topicMatch?.[1] ?? "").trim();
  const bank = bankFor(topic);
  const difficulty = /hard-difficulty/i.test(prompt) ? "hard" : /easy-difficulty/i.test(prompt) ? "easy" : "medium";
  const subtopicMatch = prompt.match(/specifically about "([^"]+)"/i);

  const picked = bank.slice(0, count);
  return {
    questions: picked.map((q) => ({
      question: q.question,
      options: q.options,
      correct: q.options[q.correct],
      explanation: q.explanation,
      topic: topic || "Data Structures & Algorithms",
      subtopic: subtopicMatch?.[1] ?? q.subtopic,
      difficulty: shiftDifficulty(q, difficulty),
    })),
  };
}

// ---------------------------------------------------------------------------
// Diagnostician
// ---------------------------------------------------------------------------

/** The prompt already carries the real numbers, so derive the report from them. */
function diagnosticianResponse(prompt: string): string {
  const lines = prompt
    .split("\n")
    .filter((l) => l.startsWith("- "))
    .slice(0, 3)
    .map((l) => l.replace(/^-\s*/, ""));

  const sessionMatch = prompt.match(/Session just completed: (\d+)\/(\d+) correct \((\d+)%\)/);
  const [, correct, total, pct] = sessionMatch ?? [];

  const weakest = lines[0]?.split(" (")[0] ?? "your weakest area";

  return `### Key Weaknesses
${lines.length ? lines.map((l, i) => `${i + 1}. ${l}`).join("\n") : "1. No history yet — take a drill to establish a baseline."}

### What Is Improving
You scored ${correct ?? 0}/${total ?? 0} (${pct ?? 0}%) on this session, and ${
    lines.length > 1 ? `**${lines[1].split(" (")[0]}** is tracking better than your weakest area` : "your attempt volume is building"
  }.

### Recommended Focus
Run one more drill on **${weakest}** before your next mock interview.

_(Simulated diagnosis — set \`LLM_MODE=live\` for a real Groq analysis.)_`;
}

// ---------------------------------------------------------------------------
// Interviewer
// ---------------------------------------------------------------------------

const TECHNICAL_QUESTIONS = [
  "Thanks for joining. To start: walk me through the project on your resume you are most proud of, and the specific technical problem it solved.",
  "Interesting. What was the time complexity of the core operation there, and how would it behave at 100x the data?",
  "Let us do a quick problem. Given an array of integers, how would you find the two numbers that sum to a target? Talk me through your approach before you code it.",
  "Good. Now, what is the difference between a process and a thread, and when would that distinction change your design?",
  "One more: explain how you would design a rate limiter for an API. What state do you need and where does it live?",
  "Finally — what is one thing you would do differently on that project now?",
];

const HR_QUESTIONS = [
  "Thanks for joining. Tell me a little about yourself and what drew you to this role.",
  "Tell me about a time a project went badly off plan. What did you do, and what did you learn?",
  "Describe a situation where you disagreed with a teammate. How did you resolve it?",
  "Where do you want to be technically in two years, and what are you doing about it?",
  "Why this company rather than another offer you might have?",
  "Do you have any questions for me?",
];

function interviewerResponse(messages: ChatMessage[], sys: string): string {
  const bank = sys.includes("behavioural") || sys.includes("behavioral") ? HR_QUESTIONS : TECHNICAL_QUESTIONS;
  const turn = Math.max(0, userTurnCount(messages) - 1);

  if (turn >= bank.length - 1) {
    return "That covers what I wanted to ask. Your answers were structured and you reasoned out loud, which is what I look for. We will be in touch — thank you for your time.";
  }

  const opener = turn === 0 ? "" : "Noted. ";
  return `${opener}${bank[turn]}`;
}

function interviewFeedback(messages: ChatMessage[]): unknown {
  const answers = asMessages(messages).filter((m) => m.role === "user");
  const words = answers.reduce((n, m) => n + m.content.split(/\s+/).length, 0);
  const avgWords = answers.length ? words / answers.length : 0;

  const communication = Math.min(10, Math.round(4 + Math.min(4, avgWords / 25)));
  const technical = Math.min(10, Math.round(4 + Math.min(4, answers.length / 2)));
  const confidence = Math.min(10, Math.round(4 + Math.min(3, avgWords / 30)));
  const overall = Math.round(((communication + technical + confidence) / 3) * 2) / 2;

  return {
    overallScore: overall,
    communication,
    technical,
    confidence,
    strengths: [
      "You answered every question rather than deflecting.",
      avgWords > 60 ? "Your answers had enough detail to follow your reasoning." : "You were concise and to the point.",
    ],
    improvements: [
      avgWords < 60 ? "Answers were short — add the trade-offs you considered, not just the conclusion." : "Structure answers as situation → action → result.",
      "Name the complexity of your approach before you are asked.",
    ],
    summary: `Simulated feedback over ${answers.length} answers averaging ${Math.round(avgWords)} words each. Overall ${overall}/10.`,
    recommendation: overall >= 7 ? "hire" : overall >= 5 ? "maybe" : "no",
  };
}

// ---------------------------------------------------------------------------
// Resume Reviewer
// ---------------------------------------------------------------------------

const RESUME_KEYWORDS = [
  "React", "Node.js", "TypeScript", "Python", "Java", "SQL", "PostgreSQL", "MongoDB", "Docker",
  "Kubernetes", "AWS", "Git", "REST", "GraphQL", "Redis", "System Design", "CI/CD", "Testing",
  "Data Structures", "Algorithms", "Linux", "Microservices",
];

function resumeResponse(prompt: string): unknown {
  const resumeMatch = prompt.match(/Resume:\s*"""([\s\S]*?)"""/);
  const resume = resumeMatch?.[1] ?? "";
  const jdMatch = prompt.match(/Job description:\s*"""([\s\S]*?)"""/);
  const jd = jdMatch?.[1] ?? "";
  const lower = resume.toLowerCase();

  const found = RESUME_KEYWORDS.filter((k) => lower.includes(k.toLowerCase()));
  const jdLower = jd.toLowerCase();
  const missing = jdLower
    ? RESUME_KEYWORDS.filter((k) => jdLower.includes(k.toLowerCase()) && !lower.includes(k.toLowerCase()))
    : RESUME_KEYWORDS.filter((k) => !lower.includes(k.toLowerCase())).slice(0, 5);

  const words = resume.split(/\s+/).length;
  const hasNumbers = /\d/.test(resume);
  const hasVerbs = /\b(built|shipped|led|designed|implemented|reduced|increased|automated)\b/i.test(resume);
  const sections = ["education", "skill", "project", "experience", "internship"].filter((s) =>
    lower.includes(s)
  );

  const coverage = found.length / RESUME_KEYWORDS.length;
  const atsScore = Math.round(
    Math.min(95, 35 + coverage * 40 + (hasNumbers ? 8 : 0) + (hasVerbs ? 7 : 0) + sections.length * 2)
  );

  return {
    atsScore,
    impactScore: Math.round(Math.min(95, 40 + (hasNumbers ? 25 : 0) + (hasVerbs ? 20 : 0))),
    clarityScore: Math.round(Math.min(95, 45 + sections.length * 8 + (words > 200 ? 15 : 0))),
    keywordsFound: found,
    keywordsMissing: missing,
    strengths: [
      found.length ? `Mentions ${found.length} relevant technologies, including ${found.slice(0, 4).join(", ")}.` : "Clean, parseable plain-text layout.",
      sections.length ? `Has the sections a screener expects: ${sections.join(", ")}.` : "Concise.",
    ],
    improvements: hasNumbers
      ? []
      : [{ section: "Projects", issue: "No quantified outcomes anywhere.", suggestion: "Add a number to every bullet — users, latency reduction, lines, throughput." }],
    rewriteSuggestions: hasVerbs
      ? []
      : [
          {
            original: "Worked on frontend development tasks",
            improved: "Shipped 6 React features used by 300+ daily users, cutting page load from 3.1s to 1.4s",
            reason: "Starts with a verb, names the scope, and quantifies the impact.",
          },
        ],
    summary: `Simulated ATS review: ${atsScore}/100 based on keyword coverage, quantified impact and section structure across ${words} words.`,
    passATS: atsScore >= 70,
  };
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

/** Produce a mock completion for the given conversation. */
export function mockComplete(messages: ChatMessage[], json: boolean): string {
  const sys = systemPrompt(messages);
  const last = lastUserMessage(messages);

  if (sys.includes("Drill Sergeant")) {
    const countMatch = last.match(/exactly (\d+) /);
    const count = Math.min(10, Math.max(1, Number.parseInt(countMatch?.[1] ?? "5", 10)));
    return JSON.stringify(drillResponse(last, count));
  }

  if (sys.includes("Diagnostician")) {
    return diagnosticianResponse(last);
  }

  if (sys.includes("Resume Reviewer")) {
    return JSON.stringify(resumeResponse(last));
  }

  // Interviewer: the feedback request arrives as a trailing user turn.
  if (json && /JSON object with exactly these keys/i.test(last)) {
    return JSON.stringify(interviewFeedback(messages));
  }

  if (/BEGIN — greet me/i.test(last)) {
    return `Hello, thanks for joining today. ${TECHNICAL_QUESTIONS[0]}`;
  }

  return interviewerResponse(messages, sys);
}
