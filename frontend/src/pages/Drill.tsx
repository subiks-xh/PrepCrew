import { useState } from "react";
import { api } from "../api/client";
import { waitForJob, type Accepted, type JobStatus } from "../api/jobs";
import type { DiagnosisResult, DrillResult, QuizGrade } from "../api/types";
import { AgentProgress } from "../components/AgentProgress";
import { Card } from "../components/Card";

type Phase = "idle" | "loading" | "answering" | "grading" | "diagnosing" | "done";

export function Drill() {
  const [topic, setTopic] = useState("");
  const [phase, setPhase] = useState<Phase>("idle");
  const [status, setStatus] = useState<JobStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [drill, setDrill] = useState<DrillResult | null>(null);
  const [answers, setAnswers] = useState<string[]>([]);
  const [grade, setGrade] = useState<QuizGrade | null>(null);
  const [diagnosis, setDiagnosis] = useState<DiagnosisResult | null>(null);

  async function start() {
    setError(null);
    setPhase("loading");
    setStatus("queued");
    setGrade(null);
    setDiagnosis(null);
    try {
      const accepted = await api<Accepted>("/api/v1/drill", {
        method: "POST",
        body: JSON.stringify(topic.trim() ? { topic: topic.trim(), count: 4 } : { count: 4 }),
      });
      const result = await waitForJob<DrillResult>(accepted, { onProgress: setStatus });
      setDrill(result);
      setAnswers(Array(result.questions.length).fill(""));
      setPhase("answering");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not generate questions");
      setPhase("idle");
    }
  }

  async function submit() {
    if (!drill) return;
    setPhase("grading");
    setError(null);
    try {
      const graded = await api<QuizGrade>("/api/v1/quiz/submit", {
        method: "POST",
        body: JSON.stringify({
          sessionId: drill.sessionId,
          answers: drill.questions.map((question, index) => ({
            questionId: question.id,
            answer: answers[index] ?? "",
          })),
        }),
      });
      setGrade(graded);

      // Hand straight to the Diagnostician: this is the crew working together.
      setPhase("diagnosing");
      setStatus("queued");
      const accepted = await api<Accepted>("/api/v1/diagnosis", {
        method: "POST",
        body: JSON.stringify({ sessionId: drill.sessionId }),
      });
      const diagnosed = await waitForJob<DiagnosisResult>(accepted, { onProgress: setStatus });
      setDiagnosis(diagnosed);
      setPhase("done");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not submit");
      setPhase("answering");
    }
  }

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold">Drill</h1>
        <p className="mt-1 text-sm text-gray-500">
          Leave the topic empty and the Drill Sergeant picks your weakest recorded area.
        </p>
      </header>

      <Card>
        <form
          className="flex flex-col gap-3 sm:flex-row"
          onSubmit={(event) => {
            event.preventDefault();
            void start();
          }}
        >
          <label htmlFor="topic" className="sr-only">
            Topic
          </label>
          <input
            id="topic"
            value={topic}
            onChange={(event) => setTopic(event.target.value)}
            placeholder="e.g. Dynamic Programming (optional)"
            className="flex-1 rounded-lg border border-white/10 bg-gray-900 px-3 py-2.5 text-sm outline-none focus:border-indigo-400"
          />
          <button
            type="submit"
            disabled={phase === "loading"}
            className="rounded-lg bg-indigo-500 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-400 disabled:opacity-60"
          >
            Generate questions
          </button>
        </form>
        {phase === "loading" && <AgentProgress status={status} agent="Drill Sergeant" error={error} />}
        {drill && phase !== "loading" && (
          <p className="mt-3 text-sm text-gray-400">{drill.message}</p>
        )}
      </Card>

      {phase === "answering" && drill && (
        <Card title={`${drill.questions.length} questions · ${drill.difficulty}`}>
          <ol className="space-y-6">
            {drill.questions.map((question, index) => (
              <li key={question.id}>
                <fieldset>
                  <legend className="text-sm font-medium text-gray-200">
                    {index + 1}. {question.prompt}
                  </legend>
                  <div className="mt-3 space-y-2">
                    {question.options.map((option, optionIndex) => {
                      const value = String(optionIndex);
                      const checked = answers[index] === value;
                      return (
                        <label
                          key={option}
                          className={`flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2 text-sm ${
                            checked ? "border-indigo-400 bg-indigo-500/10" : "border-white/10 hover:bg-white/5"
                          }`}
                        >
                          <input
                            type="radio"
                            name={`q-${question.id}`}
                            value={value}
                            checked={checked}
                            onChange={() => setAnswers((prev) => prev.map((a, i) => (i === index ? value : a)))}
                            className="mt-0.5"
                          />
                          <span className="text-gray-300">{option}</span>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
              </li>
            ))}
          </ol>
          <button
            type="button"
            onClick={() => void submit()}
            className="mt-6 rounded-lg bg-indigo-500 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-400"
          >
            Submit answers
          </button>
          {error && <p role="alert" className="mt-3 text-sm text-red-300">{error}</p>}
        </Card>
      )}

      {(phase === "grading" || phase === "diagnosing") && (
        <AgentProgress status={phase === "grading" ? "active" : status} agent={phase === "grading" ? "Grader" : "Diagnostician"} error={error} />
      )}

      {grade && (
        <Card title={`Score: ${grade.correct}/${grade.total} (${Math.round(grade.score * 100)}%)`}>
          <ul className="space-y-3">
            {grade.results.map((result, index) => (
              <li key={result.questionId} className="rounded-lg border border-white/10 p-3 text-sm">
                <p className={result.isCorrect ? "text-emerald-400" : "text-red-400"}>
                  {index + 1}. {result.isCorrect ? "Correct" : `Incorrect — you answered ${result.given || "nothing"}`}
                </p>
                {result.explanation && <p className="mt-1 text-gray-400">{result.explanation}</p>}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {diagnosis && (
        <Card title="Diagnosis" subtitle={diagnosis.diagnosis.summary}>
          {diagnosis.diagnosis.weakAreas.length === 0 ? (
            <p className="text-sm text-emerald-400">Clean session — nothing to fix.</p>
          ) : (
            <ul className="space-y-4">
              {diagnosis.diagnosis.weakAreas.map((area) => (
                <li key={`${area.topic}-${area.subtopic}`} className="rounded-lg border border-white/10 p-4">
                  <p className="text-sm font-semibold text-gray-100">
                    {area.topic}: <span className="font-normal text-gray-400">{area.subtopic}</span>
                  </p>
                  <p className="mt-2 text-xs text-gray-500">{area.evidence}</p>
                  <p className="mt-2 text-sm text-indigo-300">{area.recommendation}</p>
                </li>
              ))}
            </ul>
          )}
          {diagnosis.diagnosis.strengths.length > 0 && (
            <div className="mt-4 border-t border-white/10 pt-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Held up well</p>
              <p className="mt-1 text-sm text-gray-400">{diagnosis.diagnosis.strengths.join(" · ")}</p>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
