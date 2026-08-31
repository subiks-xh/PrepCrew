"use client";

import { useState, useEffect, useCallback, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Nav } from "@/components/Nav";
import { RequireUser } from "@/components/RequireUser";
import { Spinner } from "@/components/ui/Spinner";
import { AgentBadge } from "@/components/ui/AgentBadge";
import { ErrorBanner } from "@/components/ui/ErrorBanner";
import { TOPICS } from "@/lib/utils";
import { jsonPost } from "@/lib/api";
import type { DrillQuestion, GradedAnswer } from "@/lib/agents/types";
import { useUser } from "@/context/UserContext";
import ReactMarkdown from "react-markdown";

interface SessionResult {
  sessionId: number;
  score: number;
  correct: number;
  total: number;
  results: GradedAnswer[];
}

interface DiagnosisResult {
  diagnosis: string;
  topWeakAreas: Array<{ topic: string; subtopic: string; weaknessScore: number }>;
}

const difficultyColors: Record<string, string> = {
  easy: "text-emerald-400 bg-emerald-500/10",
  medium: "text-yellow-400 bg-yellow-500/10",
  hard: "text-red-400 bg-red-500/10",
};

function DrillContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const autoMode = searchParams.get("auto") === "true";
  const { user } = useUser();

  const [phase, setPhase] = useState<"setup" | "drilling" | "results" | "diagnosis">("setup");
  const [selectedTopic, setSelectedTopic] = useState<string>("");
  const [questionCount, setQuestionCount] = useState(5);
  const [sessionId, setSessionId] = useState<number | null>(null);
  const [questions, setQuestions] = useState<DrillQuestion[]>([]);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [selectedAnswer, setSelectedAnswer] = useState<string>("");
  const [answers, setAnswers] = useState<string[]>([]);
  const [revealed, setRevealed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [sessionResult, setSessionResult] = useState<SessionResult | null>(null);
  const [diagnosis, setDiagnosis] = useState<DiagnosisResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const startDrill = useCallback(
    async (topic: string, count: number) => {
      setLoading(true);
      setError(null);
      setPhase("drilling");
      try {
        const data = await jsonPost<{
          sessionId: number;
          questions: DrillQuestion[];
          message: string;
        }>("/api/agent/drill", { topic: topic || undefined, count });
        setSessionId(data.sessionId);
        setQuestions(data.questions);
        setMessage(data.message);
        setCurrentIdx(0);
        setAnswers([]);
        setSelectedAnswer("");
        setRevealed(false);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not generate questions.");
        setPhase("setup");
      } finally {
        setLoading(false);
      }
    },
    []
  );

  // `?auto=true` (used by the dashboard "Quick Drill" shortcut) starts a drill
  // on the user's weakest area immediately.
  useEffect(() => {
    if (!autoMode) return;
    const timer = setTimeout(() => void startDrill("", questionCount), 0);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoMode, startDrill]);

  const handleStart = () => {
    void startDrill(selectedTopic, questionCount);
  };

  const handleSelect = (opt: string) => {
    if (revealed) return;
    setSelectedAnswer(opt);
  };

  const handleReveal = () => {
    if (!selectedAnswer) return;
    setRevealed(true);
  };

  const handleNext = () => {
    const newAnswers = [...answers, selectedAnswer];
    setAnswers(newAnswers);

    if (currentIdx < questions.length - 1) {
      setCurrentIdx((i) => i + 1);
      setSelectedAnswer("");
      setRevealed(false);
    } else {
      submitSession(newAnswers);
    }
  };

  const submitSession = async (finalAnswers: string[]) => {
    setLoading(true);
    setError(null);
    try {
      const result = await jsonPost<SessionResult>("/api/agent/drill/submit", {
        sessionId,
        answers: finalAnswers,
      });
      setSessionResult(result);

      // Hand the session to the Diagnostician, which re-grades it server-side
      // and folds it into the shared weak-area profile.
      try {
        const diag = await jsonPost<DiagnosisResult>("/api/agent/diagnostician", { sessionId });
        setDiagnosis(diag);
        setPhase("diagnosis");
      } catch (e) {
        setError(e instanceof Error ? e.message : "The Diagnostician could not analyse this session.");
        setPhase("results");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not submit your answers.");
      setPhase("results");
    } finally {
      setLoading(false);
    }
  };

  const q = questions[currentIdx];
  const isCorrect = revealed && selectedAnswer === q?.correct;

  return (
    <div className="min-h-screen bg-gray-950 text-white">
      <Nav />
      <div className="max-w-3xl mx-auto px-4 sm:px-6 pt-20 pb-16">
        <ErrorBanner message={error} onDismiss={() => setError(null)} className="mb-4" />

        {phase === "setup" && (
          <div className="space-y-6">
            <div className="flex items-center gap-3 mb-6">
              <AgentBadge agent="drill" />
              <h1 className="text-2xl font-bold">Drill Sergeant</h1>
            </div>

            <div className="glass rounded-2xl p-6 border border-red-500/20">
              <h2 className="font-semibold text-lg mb-1">Configure Your Drill</h2>
              <p className="text-sm text-gray-500 mb-5">
                Leave topic empty to let the agent auto-select your weakest area.
              </p>

              <div className="space-y-5">
                <div>
                  <label className="text-sm font-medium text-gray-300 mb-2 block">
                    Topic <span className="text-gray-600">(optional — AI will auto-pick if empty)</span>
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <button
                      onClick={() => setSelectedTopic("")}
                      className={`text-xs px-3 py-1.5 rounded-full border transition-all font-medium ${
                        selectedTopic === ""
                          ? "bg-red-600 border-red-500 text-white"
                          : "border-white/10 text-gray-400 hover:border-white/20"
                      }`}
                    >
                      🤖 Auto-select (AI picks)
                    </button>
                    {TOPICS.map((t) => (
                      <button
                        key={t}
                        onClick={() => setSelectedTopic(t)}
                        className={`text-xs px-3 py-1.5 rounded-full border transition-all font-medium ${
                          selectedTopic === t
                            ? "bg-red-600 border-red-500 text-white"
                            : "border-white/10 text-gray-400 hover:border-white/20"
                        }`}
                      >
                        {t}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="text-sm font-medium text-gray-300 mb-2 block">
                    Questions: <span className="text-red-400 font-bold">{questionCount}</span>
                  </label>
                  <input
                    type="range"
                    min={3}
                    max={10}
                    value={questionCount}
                    onChange={(e) => setQuestionCount(Number(e.target.value))}
                    className="w-full accent-red-500"
                  />
                  <div className="flex justify-between text-xs text-gray-600 mt-1">
                    <span>3 (quick)</span><span>10 (full drill)</span>
                  </div>
                </div>

                <button
                  onClick={handleStart}
                  disabled={loading}
                  className="w-full bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white font-semibold py-3.5 rounded-xl transition-all flex items-center justify-center gap-2"
                >
                  {loading ? <Spinner size="sm" /> : "⚡"}
                  {loading ? "Generating questions..." : "Start Drill Session"}
                </button>
              </div>
            </div>
          </div>
        )}

        {phase === "drilling" && (
          <>
            {loading ? (
              <div className="flex flex-col items-center justify-center h-64 gap-4">
                <Spinner size="lg" />
                <p className="text-gray-500 text-sm">Drill Sergeant is loading your questions...</p>
              </div>
            ) : q ? (
              <div className="space-y-5">
                {/* Agent message */}
                {message && currentIdx === 0 && (
                  <div className="bg-red-500/10 border border-red-500/20 rounded-xl p-4 flex gap-3">
                    <div className="text-xl">⚡</div>
                    <p className="text-sm text-red-300">{message}</p>
                  </div>
                )}

                {/* Progress */}
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <AgentBadge agent="drill" />
                    <span className="text-sm text-gray-500">
                      {currentIdx + 1} / {questions.length}
                    </span>
                  </div>
                  <span className={`text-xs px-2 py-1 rounded-full font-medium ${difficultyColors[q.difficulty] ?? difficultyColors.medium}`}>
                    {q.difficulty}
                  </span>
                </div>

                <div className="h-1 bg-gray-800 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-red-500 rounded-full transition-all"
                    style={{ width: `${((currentIdx) / questions.length) * 100}%` }}
                  />
                </div>

                {/* Question card */}
                <div className="glass rounded-2xl p-6 border border-white/5">
                  <div className="text-xs text-gray-500 mb-3 font-medium uppercase tracking-wide">
                    {q.subtopic}
                  </div>
                  <p className="text-lg font-medium text-gray-100 mb-6 leading-relaxed">
                    {q.question}
                  </p>

                  <div className="space-y-3">
                    {q.options.map((opt) => {
                      let cls = "border-white/10 text-gray-300 hover:border-white/25 hover:bg-white/5";
                      if (revealed) {
                        if (opt === q.correct) cls = "border-emerald-500/50 bg-emerald-500/15 text-emerald-300";
                        else if (opt === selectedAnswer) cls = "border-red-500/50 bg-red-500/15 text-red-300";
                        else cls = "border-white/5 text-gray-600";
                      } else if (opt === selectedAnswer) {
                        cls = "border-red-500/50 bg-red-500/15 text-white";
                      }
                      return (
                        <button
                          key={opt}
                          onClick={() => handleSelect(opt)}
                          className={`w-full text-left p-3.5 rounded-xl border text-sm transition-all ${cls}`}
                        >
                          {opt}
                        </button>
                      );
                    })}
                  </div>

                  {revealed && (
                    <div className={`mt-5 p-4 rounded-xl border ${isCorrect ? "bg-emerald-500/10 border-emerald-500/20" : "bg-red-500/10 border-red-500/20"}`}>
                      <div className={`font-semibold text-sm mb-1 ${isCorrect ? "text-emerald-400" : "text-red-400"}`}>
                        {isCorrect ? "✓ Correct!" : "✗ Incorrect"}
                      </div>
                      <p className="text-sm text-gray-400">{q.explanation}</p>
                    </div>
                  )}
                </div>

                <div className="flex gap-3">
                  {!revealed ? (
                    <button
                      onClick={handleReveal}
                      disabled={!selectedAnswer}
                      className="flex-1 bg-red-600 hover:bg-red-500 disabled:opacity-40 disabled:cursor-not-allowed text-white font-semibold py-3 rounded-xl transition-all"
                    >
                      Check Answer
                    </button>
                  ) : (
                    <button
                      onClick={handleNext}
                      className="flex-1 bg-indigo-600 hover:bg-indigo-500 text-white font-semibold py-3 rounded-xl transition-all"
                    >
                      {currentIdx < questions.length - 1 ? "Next Question →" : "Finish & Get Diagnosis"}
                    </button>
                  )}
                </div>
              </div>
            ) : null}
          </>
        )}

        {phase === "diagnosis" && sessionResult && (
          <div className="space-y-6">
            {/* Score */}
            <div className="glass rounded-2xl p-6 border border-white/5 text-center">
              <div className="text-5xl font-black mb-2" style={{
                color: sessionResult.score >= 0.8 ? "#10b981" : sessionResult.score >= 0.5 ? "#f59e0b" : "#ef4444"
              }}>
                {Math.round(sessionResult.score * 100)}%
              </div>
              <p className="text-gray-400">
                {sessionResult.correct} / {sessionResult.total} correct
              </p>
              <p className="text-sm text-gray-600 mt-1">
                {sessionResult.score >= 0.8 ? "Excellent session! 🔥" : sessionResult.score >= 0.5 ? "Good effort. Keep drilling." : "Rough session — but now the Diagnostician has data."}
              </p>
            </div>

            {/* Diagnostician report */}
            {diagnosis && (
              <div className="glass rounded-2xl p-6 border border-blue-500/20">
                <div className="flex items-center gap-2 mb-4">
                  <AgentBadge agent="diagnostician" />
                  <span className="text-sm text-gray-400">Diagnostic Report</span>
                </div>
                <div className="prose prose-invert prose-sm max-w-none text-gray-300">
                  <ReactMarkdown>{diagnosis.diagnosis}</ReactMarkdown>
                </div>
              </div>
            )}

            {/* Question breakdown */}
            <div className="glass rounded-2xl p-6 border border-white/5">
              <h3 className="font-semibold text-sm text-gray-300 mb-4">Question Breakdown</h3>
              <div className="space-y-3">
                {sessionResult.results.map((r, i) => (
                  <div
                    key={i}
                    className={`p-3 rounded-xl border text-sm ${r.isCorrect ? "border-emerald-500/20 bg-emerald-500/5" : "border-red-500/20 bg-red-500/5"}`}
                  >
                    <div className="flex items-start gap-2">
                      <span>{r.isCorrect ? "✓" : "✗"}</span>
                      <div className="flex-1 min-w-0">
                        <p className="text-gray-300 font-medium text-xs mb-1">{r.subtopic}</p>
                        <p className="text-gray-400 text-xs leading-relaxed">{r.question.substring(0, 100)}...</p>
                        {!r.isCorrect && (
                          <p className="text-xs text-gray-500 mt-1">
                            Your answer: <span className="text-red-400">{r.userAnswer?.substring(0, 50)}</span>
                          </p>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex gap-3">
              <button
                onClick={() => { setPhase("setup"); setQuestions([]); setAnswers([]); }}
                className="flex-1 bg-red-600 hover:bg-red-500 text-white font-semibold py-3 rounded-xl transition-all"
              >
                ⚡ Another Drill
              </button>
              <button
                onClick={() => router.push("/dashboard")}
                className="flex-1 border border-white/10 hover:border-white/20 text-gray-300 font-semibold py-3 rounded-xl transition-all"
              >
                📊 Dashboard
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default function DrillPage() {
  return (
    <RequireUser>
      <Suspense
        fallback={
          <div className="min-h-screen bg-gray-950 flex items-center justify-center">
            <Spinner size="lg" />
          </div>
        }
      >
        <DrillContent />
      </Suspense>
    </RequireUser>
  );
}
