import { useEffect, useRef, useState } from "react";
import { api } from "../api/client";
import { waitForJob, type Accepted, type JobStatus } from "../api/jobs";
import type { InterviewTurn } from "../api/types";
import { AgentProgress } from "../components/AgentProgress";
import { Card } from "../components/Card";

interface Message {
  role: "interviewer" | "candidate";
  content: string;
  probedTopic?: string | null;
}

export function Interview() {
  const [company, setCompany] = useState("");
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [thinking, setThinking] = useState(false);
  const [status, setStatus] = useState<JobStatus | null>(null);
  const [feedback, setFeedback] = useState<InterviewTurn["feedback"]>(null);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  // Keeps the latest exchange visible without the user scrolling for it.
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, thinking]);

  async function start() {
    if (!company.trim()) return;
    setError(null);
    setThinking(true);
    setStatus("queued");
    setMessages([]);
    setFeedback(null);
    try {
      const accepted = await api<Accepted & { sessionId: string }>("/api/v1/interview/start", {
        method: "POST",
        body: JSON.stringify({ targetCompany: company.trim(), interviewType: "technical" }),
      });
      setSessionId(accepted.sessionId);
      const turn = await waitForJob<InterviewTurn>({ ...accepted }, { onProgress: setStatus });
      setMessages([{ role: "interviewer", content: turn.message }]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start the interview");
    } finally {
      setThinking(false);
    }
  }

  async function send(endInterview = false) {
    if (!sessionId || (!draft.trim() && !endInterview)) return;
    const message = draft.trim();
    setDraft("");
    setMessages((prev) => [...prev, { role: "candidate", content: message || "(ended the interview)" }]);
    setThinking(true);
    setStatus("queued");
    setError(null);
    try {
      const accepted = await api<Accepted>("/api/v1/interview/message", {
        method: "POST",
        body: JSON.stringify({ sessionId, userMessage: message || "I'd like to end the interview.", endInterview }),
      });
      const turn = await waitForJob<InterviewTurn>(accepted, { onProgress: setStatus });
      setMessages((prev) => [
        ...prev,
        { role: "interviewer", content: turn.message, probedTopic: turn.probedTopic ?? null },
      ]);
      if (turn.feedback) setFeedback(turn.feedback);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The interviewer did not respond");
    } finally {
      setThinking(false);
    }
  }

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold">Mock interview</h1>
        <p className="mt-1 text-sm text-gray-500">
          The Interviewer follows up on what you actually say, and periodically probes a weak
          area the Diagnostician recorded.
        </p>
      </header>

      {!sessionId && (
        <Card>
          <form
            className="flex flex-col gap-3 sm:flex-row"
            onSubmit={(event) => {
              event.preventDefault();
              void start();
            }}
          >
            <label htmlFor="company" className="sr-only">Target company</label>
            <input
              id="company"
              value={company}
              onChange={(event) => setCompany(event.target.value)}
              placeholder="Target company, e.g. Google"
              className="flex-1 rounded-lg border border-white/10 bg-gray-900 px-3 py-2.5 text-sm outline-none focus:border-indigo-400"
            />
            <button type="submit" disabled={thinking} className="rounded-lg bg-indigo-500 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-400 disabled:opacity-60">
              Start interview
            </button>
          </form>
          {thinking && <AgentProgress status={status} agent="Interviewer" error={error} />}
        </Card>
      )}

      {sessionId && (
        <Card title="Interview in progress">
          <div className="max-h-[28rem] space-y-3 overflow-y-auto pr-1" role="log" aria-live="polite" aria-label="Interview transcript">
            {messages.map((message, index) => (
              <div key={index} className={message.role === "candidate" ? "flex justify-end" : "flex justify-start"}>
                <div
                  className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm ${
                    message.role === "candidate"
                      ? "bg-indigo-500 text-white"
                      : "border border-white/10 bg-white/[0.04] text-gray-200"
                  }`}
                >
                  {message.probedTopic && (
                    <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-amber-300">
                      Probing a known weak area · {message.probedTopic}
                    </p>
                  )}
                  {message.content}
                </div>
              </div>
            ))}
            {thinking && (
              <div className="flex justify-start" aria-label="Interviewer is typing">
                <div className="flex items-center gap-1 rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3">
                  {[0, 1, 2].map((dot) => (
                    <span
                      key={dot}
                      className="h-1.5 w-1.5 animate-bounce rounded-full bg-gray-400"
                      style={{ animationDelay: `${dot * 120}ms` }}
                    />
                  ))}
                </div>
              </div>
            )}
            <div ref={endRef} />
          </div>

          {!feedback && (
            <form
              className="mt-4 flex flex-col gap-2 sm:flex-row"
              onSubmit={(event) => {
                event.preventDefault();
                void send();
              }}
            >
              <label htmlFor="answer" className="sr-only">Your answer</label>
              <textarea
                id="answer"
                value={draft}
                rows={2}
                onChange={(event) => setDraft(event.target.value)}
                placeholder="Type your answer…"
                className="flex-1 resize-y rounded-lg border border-white/10 bg-gray-900 px-3 py-2.5 text-sm outline-none focus:border-indigo-400"
              />
              <div className="flex gap-2">
                <button type="submit" disabled={thinking || !draft.trim()} className="rounded-lg bg-indigo-500 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-400 disabled:opacity-60">
                  Send
                </button>
                <button
                  type="button"
                  onClick={() => void send(true)}
                  disabled={thinking}
                  className="rounded-lg border border-white/10 px-4 py-2.5 text-sm text-gray-300 hover:bg-white/5 disabled:opacity-60"
                >
                  End &amp; get feedback
                </button>
              </div>
            </form>
          )}
          {error && <p role="alert" className="mt-3 text-sm text-red-300">{error}</p>}
        </Card>
      )}

      {feedback && (
        <Card title={`Feedback — ${Math.round(feedback.score * 100)}%`}>
          <p className="text-sm text-gray-300">{feedback.recommendation}</p>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-emerald-400">Strengths</p>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-gray-400">
                {feedback.strengths.map((item) => <li key={item}>{item}</li>)}
              </ul>
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-amber-400">Work on</p>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-gray-400">
                {feedback.improvements.map((item) => <li key={item}>{item}</li>)}
              </ul>
            </div>
          </div>
          {feedback.weakAreasProbed.length > 0 && (
            <p className="mt-4 border-t border-white/10 pt-4 text-xs text-gray-500">
              Weak areas exercised: {feedback.weakAreasProbed.join(", ")}
            </p>
          )}
        </Card>
      )}
    </div>
  );
}
