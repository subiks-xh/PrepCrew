"use client";

import { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { Nav } from "@/components/Nav";
import { Spinner } from "@/components/ui/Spinner";
import { AgentBadge } from "@/components/ui/AgentBadge";
import { COMPANIES } from "@/lib/utils";
import ReactMarkdown from "react-markdown";

interface Message {
  role: "user" | "assistant";
  content: string;
  timestamp: Date;
}

interface Feedback {
  overallScore: number;
  communication: number;
  technical: number;
  confidence: number;
  strengths: string[];
  improvements: string[];
  summary: string;
  recommendation: "hire" | "maybe" | "no";
}

const recommendationConfig = {
  hire: { label: "Strong Hire ✅", color: "text-emerald-400", bg: "bg-emerald-500/10 border-emerald-500/20" },
  maybe: { label: "Borderline 🤔", color: "text-yellow-400", bg: "bg-yellow-500/10 border-yellow-500/20" },
  no: { label: "Not This Round ❌", color: "text-red-400", bg: "bg-red-500/10 border-red-500/20" },
};

export default function InterviewPage() {
  const router = useRouter();
  const [user, setUser] = useState<{ id: number; name: string } | null>(null);
  const [phase, setPhase] = useState<"setup" | "interview" | "feedback">("setup");
  const [targetCompany, setTargetCompany] = useState<string>("Cognizant GenC Next");
  const [interviewType, setInterviewType] = useState<"technical" | "hr" | "mixed">("mixed");
  const [sessionId, setSessionId] = useState<number | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [isTyping, setIsTyping] = useState(false);
  const [exchangeCount, setExchangeCount] = useState(0);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const stored = localStorage.getItem("prepcrew_user");
    if (!stored) { router.push("/"); return; }
    setUser(JSON.parse(stored));
  }, [router]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isTyping]);

  const startInterview = async () => {
    if (!user) return;
    setLoading(true);
    try {
      const res = await fetch("/api/agent/interview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: user.id, targetCompany, interviewType }),
      });
      const data = await res.json();
      setSessionId(data.sessionId);
      setMessages([{ role: "assistant", content: data.message, timestamp: new Date() }]);
      setPhase("interview");
      setExchangeCount(0);
    } catch {
      alert("Failed to start interview. Check your API key.");
    } finally {
      setLoading(false);
    }
  };

  const sendMessage = async () => {
    if (!input.trim() || !sessionId || isTyping) return;
    const userMsg = input.trim();
    setInput("");
    setMessages((prev) => [...prev, { role: "user", content: userMsg, timestamp: new Date() }]);
    setIsTyping(true);

    try {
      const res = await fetch("/api/agent/interview", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId, userMessage: userMsg }),
      });
      const data = await res.json();
      setMessages((prev) => [...prev, { role: "assistant", content: data.message, timestamp: new Date() }]);
      setExchangeCount((c) => c + 1);
    } catch {
      setMessages((prev) => [...prev, {
        role: "assistant",
        content: "I apologize, there was a technical issue. Please continue.",
        timestamp: new Date(),
      }]);
    } finally {
      setIsTyping(false);
      setTimeout(() => inputRef.current?.focus(), 100);
    }
  };

  const endInterview = async () => {
    if (!sessionId || isTyping) return;
    setIsTyping(true);
    try {
      const res = await fetch("/api/agent/interview", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId, userMessage: "Thank you for the interview.", endInterview: true }),
      });
      const data = await res.json();
      setMessages((prev) => [...prev, { role: "assistant", content: data.message, timestamp: new Date() }]);
      setFeedback(data.feedback);
      setPhase("feedback");
    } catch {
      alert("Failed to end interview.");
    } finally {
      setIsTyping(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  };

  return (
    <div className="min-h-screen bg-gray-950 text-white flex flex-col">
      <Nav userName={user?.name} />
      <div className="flex-1 max-w-3xl w-full mx-auto px-4 sm:px-6 pt-20 pb-6 flex flex-col">

        {phase === "setup" && (
          <div className="my-auto space-y-6">
            <div className="flex items-center gap-3 mb-6">
              <AgentBadge agent="interviewer" />
              <h1 className="text-2xl font-bold">Mock Interview</h1>
            </div>

            <div className="glass rounded-2xl p-6 border border-purple-500/20">
              <h2 className="font-semibold text-lg mb-1">Configure Your Interview</h2>
              <p className="text-sm text-gray-500 mb-6">
                The Interviewer agent knows your weak areas and will probe them during the session.
              </p>

              <div className="space-y-5">
                <div>
                  <label className="text-sm font-medium text-gray-300 mb-2 block">Target Company</label>
                  <div className="flex flex-wrap gap-2">
                    {COMPANIES.map((c) => (
                      <button
                        key={c}
                        onClick={() => setTargetCompany(c)}
                        className={`text-xs px-3 py-1.5 rounded-full border transition-all font-medium ${
                          targetCompany === c
                            ? "bg-purple-600 border-purple-500 text-white"
                            : "border-white/10 text-gray-400 hover:border-white/20"
                        }`}
                      >
                        {c}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="text-sm font-medium text-gray-300 mb-2 block">Interview Type</label>
                  <div className="flex gap-3">
                    {(["technical", "hr", "mixed"] as const).map((t) => (
                      <button
                        key={t}
                        onClick={() => setInterviewType(t)}
                        className={`flex-1 py-2.5 rounded-xl border text-sm font-medium transition-all capitalize ${
                          interviewType === t
                            ? "bg-purple-600 border-purple-500 text-white"
                            : "border-white/10 text-gray-400 hover:border-white/20"
                        }`}
                      >
                        {t === "technical" ? "💻 Technical" : t === "hr" ? "👤 HR" : "🎯 Mixed"}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="bg-purple-500/10 border border-purple-500/20 rounded-xl p-4 text-sm text-purple-300">
                  <strong className="block mb-1">💡 Tips for a good session:</strong>
                  <ul className="text-xs text-purple-400 space-y-1 list-disc list-inside">
                    <li>Answer as you would in a real interview — full sentences</li>
                    <li>If you don&apos;t know, say so and explain what you do know</li>
                    <li>The agent will ask follow-ups based on your answers</li>
                    <li>End the interview when you&apos;re done for structured feedback</li>
                  </ul>
                </div>

                <button
                  onClick={startInterview}
                  disabled={loading}
                  className="w-full bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white font-semibold py-3.5 rounded-xl transition-all flex items-center justify-center gap-2"
                >
                  {loading ? <Spinner size="sm" /> : "🎯"}
                  {loading ? "Starting interview..." : `Start ${interviewType} Interview at ${targetCompany}`}
                </button>
              </div>
            </div>
          </div>
        )}

        {phase === "interview" && (
          <>
            {/* Header */}
            <div className="flex items-center justify-between mb-4 pt-2">
              <div className="flex items-center gap-2">
                <AgentBadge agent="interviewer" />
                <span className="text-sm text-gray-400">
                  {targetCompany} · {interviewType}
                </span>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-xs text-gray-600">{exchangeCount} exchanges</span>
                {exchangeCount >= 4 && (
                  <button
                    onClick={endInterview}
                    disabled={isTyping}
                    className="text-xs bg-purple-600/20 border border-purple-500/30 text-purple-300 px-3 py-1.5 rounded-lg hover:bg-purple-600/30 transition-all disabled:opacity-50"
                  >
                    End & Get Feedback
                  </button>
                )}
              </div>
            </div>

            {/* Chat */}
            <div className="flex-1 overflow-y-auto space-y-4 mb-4 min-h-0 pr-1">
              {messages.map((msg, i) => (
                <div key={i} className={`flex ${msg.role === "user" ? "justify-end" : "justify-start"}`}>
                  <div className={`max-w-[85%] ${msg.role === "user" ? "order-2" : ""}`}>
                    {msg.role === "assistant" && (
                      <div className="flex items-center gap-2 mb-1.5">
                        <div className="w-6 h-6 rounded-full bg-purple-600 flex items-center justify-center text-xs">🎯</div>
                        <span className="text-xs text-gray-500">Interviewer · {targetCompany}</span>
                      </div>
                    )}
                    <div
                      className={`rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                        msg.role === "user"
                          ? "bg-indigo-600 text-white rounded-tr-sm"
                          : "bg-gray-800/80 text-gray-200 rounded-tl-sm border border-white/5"
                      }`}
                    >
                      {msg.role === "assistant" ? (
                        <div className="prose prose-invert prose-sm max-w-none">
                          <ReactMarkdown>{msg.content}</ReactMarkdown>
                        </div>
                      ) : (
                        msg.content
                      )}
                    </div>
                  </div>
                </div>
              ))}

              {isTyping && (
                <div className="flex justify-start">
                  <div className="bg-gray-800/80 border border-white/5 rounded-2xl rounded-tl-sm px-4 py-3">
                    <div className="flex gap-1 items-center h-4">
                      {[0, 1, 2].map((i) => (
                        <div
                          key={i}
                          className="typing-dot w-2 h-2 bg-purple-400 rounded-full"
                          style={{ animationDelay: `${i * 0.2}s` }}
                        />
                      ))}
                    </div>
                  </div>
                </div>
              )}
              <div ref={messagesEndRef} />
            </div>

            {/* Input */}
            <div className="glass border border-white/10 rounded-2xl p-3 flex gap-3 items-end">
              <textarea
                ref={inputRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Your answer... (Enter to send, Shift+Enter for newline)"
                rows={2}
                className="flex-1 bg-transparent text-sm text-gray-200 placeholder-gray-600 resize-none focus:outline-none leading-relaxed"
              />
              <div className="flex flex-col gap-2 items-end">
                <button
                  onClick={sendMessage}
                  disabled={!input.trim() || isTyping}
                  className="bg-purple-600 hover:bg-purple-500 disabled:opacity-40 disabled:cursor-not-allowed text-white px-4 py-2 rounded-xl text-sm font-medium transition-all"
                >
                  Send
                </button>
                {exchangeCount >= 4 && (
                  <button
                    onClick={endInterview}
                    disabled={isTyping}
                    className="text-xs text-purple-400 hover:text-purple-300 disabled:opacity-40"
                  >
                    Finish →
                  </button>
                )}
              </div>
            </div>
          </>
        )}

        {phase === "feedback" && feedback && (
          <div className="space-y-5 my-4">
            <div className="flex items-center gap-3">
              <AgentBadge agent="interviewer" />
              <h2 className="text-xl font-bold">Interview Feedback</h2>
            </div>

            {/* Overall */}
            <div className="glass rounded-2xl p-6 border border-white/5">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <div className="text-4xl font-black text-white">
                    {feedback.overallScore}
                    <span className="text-xl text-gray-500">/10</span>
                  </div>
                  <div className="text-sm text-gray-500 mt-0.5">Overall Score</div>
                </div>
                <div className={`px-4 py-2 rounded-xl border text-sm font-bold ${recommendationConfig[feedback.recommendation ?? "maybe"].bg} ${recommendationConfig[feedback.recommendation ?? "maybe"].color}`}>
                  {recommendationConfig[feedback.recommendation ?? "maybe"].label}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                {[
                  { label: "Communication", score: feedback.communication },
                  { label: "Technical", score: feedback.technical },
                  { label: "Confidence", score: feedback.confidence },
                ].map((m) => (
                  <div key={m.label} className="bg-gray-900/50 rounded-xl p-3 text-center">
                    <div className="text-xl font-bold text-indigo-400">{m.score}/10</div>
                    <div className="text-xs text-gray-500 mt-0.5">{m.label}</div>
                  </div>
                ))}
              </div>
            </div>

            <div className="glass rounded-2xl p-5 border border-white/5">
              <h3 className="font-semibold text-sm text-gray-300 mb-3">📝 Summary</h3>
              <p className="text-sm text-gray-400 leading-relaxed">{feedback.summary}</p>
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <div className="glass rounded-2xl p-5 border border-emerald-500/20">
                <h3 className="font-semibold text-sm text-emerald-400 mb-3">✅ Strengths</h3>
                <ul className="space-y-2">
                  {feedback.strengths?.map((s, i) => (
                    <li key={i} className="text-sm text-gray-400 flex gap-2">
                      <span className="text-emerald-500 mt-0.5">•</span>{s}
                    </li>
                  ))}
                </ul>
              </div>
              <div className="glass rounded-2xl p-5 border border-orange-500/20">
                <h3 className="font-semibold text-sm text-orange-400 mb-3">📈 Improve</h3>
                <ul className="space-y-2">
                  {feedback.improvements?.map((s, i) => (
                    <li key={i} className="text-sm text-gray-400 flex gap-2">
                      <span className="text-orange-500 mt-0.5">•</span>{s}
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            <div className="flex gap-3">
              <button
                onClick={() => { setPhase("setup"); setMessages([]); setFeedback(null); setExchangeCount(0); }}
                className="flex-1 bg-purple-600 hover:bg-purple-500 text-white font-semibold py-3 rounded-xl transition-all"
              >
                🎯 New Interview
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
