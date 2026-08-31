"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { Nav } from "@/components/Nav";
import { RequireUser } from "@/components/RequireUser";
import { Spinner } from "@/components/ui/Spinner";
import { AgentBadge } from "@/components/ui/AgentBadge";
import { ErrorBanner } from "@/components/ui/ErrorBanner";
import { COMPANIES } from "@/lib/utils";
import { jsonPost } from "@/lib/api";

interface ResumeFeedback {
  atsScore: number;
  impactScore: number;
  clarityScore: number;
  keywordsFound: string[];
  keywordsMissing: string[];
  strengths: string[];
  improvements: Array<{ section: string; issue: string; suggestion: string }>;
  rewriteSuggestions: Array<{ original: string; improved: string; reason: string }>;
  summary: string;
  passATS: boolean;
}

const SAMPLE_RESUME = `John Doe
john.doe@email.com | +91-9876543210 | github.com/johndoe | linkedin.com/in/johndoe

EDUCATION
B.Tech Computer Science Engineering | XYZ University | 2021-2025 | CGPA: 8.2/10

SKILLS
Programming: Python, Java, C++, JavaScript
Web: HTML, CSS, React, Node.js
Database: MySQL, MongoDB
Tools: Git, VS Code

PROJECTS
Library Management System (2024)
- Built a full-stack application using Node.js and React
- Implemented user authentication and book management features
- Used MySQL for data storage

INTERNSHIP
Web Developer Intern | ABC Tech | June 2024 - August 2024
- Worked on frontend development tasks
- Fixed bugs and added new features

ACHIEVEMENTS
- Won college hackathon 2023
- 3rd place in coding competition
- Active member of coding club`;

export default function ResumePage() {
  return (
    <RequireUser>
      <ResumeContent />
    </RequireUser>
  );
}

function ResumeContent() {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [phase, setPhase] = useState<"form" | "results">("form");
  const [targetCompany, setTargetCompany] = useState<string>("Cognizant GenC Next");
  const [jobDescription, setJobDescription] = useState("");
  const [resumeText, setResumeText] = useState("");
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<ResumeFeedback | null>(null);
  const [atsScore, setAtsScore] = useState(0);
  const [activeTab, setActiveTab] = useState<"overview" | "keywords" | "improvements" | "rewrites">("overview");

  /** Load a .txt/.md/.doc resume the student dropped in, so they do not have to copy-paste. */
  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 2_000_000) {
      setError("That file is too large (max 2 MB).");
      return;
    }
    setError(null);
    try {
      const text = await file.text();
      if (!text.trim()) {
        setError("That file had no readable text. If it is a PDF, copy the text out and paste it below.");
        return;
      }
      setResumeText(text);
    } catch {
      setError("Could not read that file. Paste your resume text instead.");
    }
  };

  const handleSubmit = async () => {
    if (!resumeText.trim()) {
      setError("Please paste your resume text, or upload a text file.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const data = await jsonPost<{ atsScore: number; feedback: ResumeFeedback }>(
        "/api/agent/resume",
        { targetCompany, jobDescription, resumeText }
      );
      setFeedback(data.feedback);
      setAtsScore(data.atsScore);
      setPhase("results");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not analyse your resume.");
    } finally {
      setLoading(false);
    }
  };

  const scoreBar = (score: number, label: string, color: string) => (
    <div>
      <div className="flex items-center justify-between mb-1">
        <span className="text-xs text-gray-400">{label}</span>
        <span className="text-xs font-bold text-white">{score}</span>
      </div>
      <div className="h-2 bg-gray-800 rounded-full overflow-hidden">
        <div
          className={`h-full rounded-full transition-all ${color}`}
          style={{ width: `${score}%` }}
        />
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-gray-950 text-white">
      <Nav />
      <div className="max-w-4xl mx-auto px-4 sm:px-6 pt-20 pb-16">

        <div className="flex items-center gap-3 mb-8">
          <AgentBadge agent="resume" />
          <h1 className="text-2xl font-bold">Resume Reviewer</h1>
        </div>

        <ErrorBanner message={error} onDismiss={() => setError(null)} className="mb-6" />

        {phase === "form" ? (
          <div className="grid lg:grid-cols-5 gap-6">
            {/* Left: Controls */}
            <div className="lg:col-span-2 space-y-5">
              <div className="glass rounded-2xl p-5 border border-emerald-500/20">
                <h2 className="font-semibold text-sm text-gray-300 mb-4">Target Company</h2>
                <div className="flex flex-wrap gap-2">
                  {COMPANIES.map((c) => (
                    <button
                      key={c}
                      onClick={() => setTargetCompany(c)}
                      className={`text-xs px-2.5 py-1.5 rounded-full border transition-all font-medium ${
                        targetCompany === c
                          ? "bg-emerald-600 border-emerald-500 text-white"
                          : "border-white/10 text-gray-400 hover:border-white/20"
                      }`}
                    >
                      {c}
                    </button>
                  ))}
                </div>
              </div>

              <div className="glass rounded-2xl p-5 border border-white/5">
                <h2 className="font-semibold text-sm text-gray-300 mb-2">
                  Job Description{" "}
                  <span className="text-gray-600 font-normal">(optional)</span>
                </h2>
                <p className="text-xs text-gray-600 mb-3">
                  Paste the JD for more accurate ATS matching and keyword analysis.
                </p>
                <textarea
                  value={jobDescription}
                  onChange={(e) => setJobDescription(e.target.value)}
                  placeholder="Paste job description here..."
                  rows={6}
                  className="w-full bg-gray-900 border border-white/10 rounded-xl px-3 py-2.5 text-sm text-gray-300 placeholder-gray-600 focus:outline-none focus:border-emerald-500/40 resize-none"
                />
              </div>

              <div className="bg-emerald-500/10 border border-emerald-500/20 rounded-xl p-4 text-sm text-emerald-300">
                <strong className="block mb-1">📄 What you get:</strong>
                <ul className="text-xs text-emerald-400 space-y-1 list-disc list-inside">
                  <li>ATS compatibility score</li>
                  <li>Missing keywords for this company</li>
                  <li>Section-by-section improvements</li>
                  <li>Specific rewrite suggestions</li>
                </ul>
              </div>
            </div>

            {/* Right: Resume input */}
            <div className="lg:col-span-3 glass rounded-2xl p-5 border border-white/5">
              <div className="flex items-center justify-between mb-3">
                <h2 className="font-semibold text-sm text-gray-300">Your Resume Text</h2>
                <div className="flex items-center gap-3">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".txt,.md,.text,text/plain"
                    className="hidden"
                    onChange={(e) => {
                      void handleFile(e.target.files?.[0]);
                      e.target.value = "";
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="text-xs text-emerald-400 hover:underline"
                  >
                    Upload .txt / .md
                  </button>
                  <button
                    type="button"
                    onClick={() => setResumeText(SAMPLE_RESUME)}
                    className="text-xs text-indigo-400 hover:underline"
                  >
                    Load sample →
                  </button>
                </div>
              </div>
              <textarea
                value={resumeText}
                onChange={(e) => setResumeText(e.target.value)}
                placeholder="Paste your resume text here... (plain text works best)"
                rows={18}
                className="w-full bg-gray-900 border border-white/10 rounded-xl px-4 py-3 text-sm text-gray-300 placeholder-gray-600 focus:outline-none focus:border-emerald-500/40 resize-none font-mono leading-relaxed"
              />
              <button
                onClick={handleSubmit}
                disabled={loading || !resumeText.trim()}
                className="mt-4 w-full bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 disabled:cursor-not-allowed text-white font-semibold py-3.5 rounded-xl transition-all flex items-center justify-center gap-2"
              >
                {loading ? <Spinner size="sm" /> : "📄"}
                {loading ? "Analyzing your resume..." : "Analyze Resume for " + targetCompany}
              </button>
            </div>
          </div>
        ) : (
          feedback && (
            <div className="space-y-5">
              {/* Score overview bar */}
              <div className="glass rounded-2xl p-6 border border-white/5">
                <div className="flex flex-wrap items-center gap-6 mb-5">
                  <div className="text-center">
                    <div
                      className="text-5xl font-black"
                      style={{
                        color: atsScore >= 70 ? "#10b981" : atsScore >= 50 ? "#f59e0b" : "#ef4444",
                      }}
                    >
                      {atsScore}
                    </div>
                    <div className="text-xs text-gray-500 mt-0.5">ATS Score</div>
                  </div>
                  <div className="flex-1 min-w-[200px] space-y-2.5">
                    {scoreBar(feedback.atsScore, "ATS Compatibility", "bg-blue-500")}
                    {scoreBar(feedback.impactScore, "Impact Score", "bg-purple-500")}
                    {scoreBar(feedback.clarityScore, "Clarity Score", "bg-emerald-500")}
                  </div>
                  <div className={`px-4 py-2 rounded-xl border text-sm font-bold ${feedback.passATS ? "bg-emerald-500/10 border-emerald-500/20 text-emerald-400" : "bg-red-500/10 border-red-500/20 text-red-400"}`}>
                    {feedback.passATS ? "✅ ATS Pass" : "❌ ATS Fail"}
                  </div>
                </div>
                <p className="text-sm text-gray-400 leading-relaxed border-t border-white/5 pt-4">
                  {feedback.summary}
                </p>
              </div>

              {/* Tabs */}
              <div className="flex gap-2 bg-gray-900/50 p-1 rounded-xl">
                {(["overview", "keywords", "improvements", "rewrites"] as const).map((tab) => (
                  <button
                    key={tab}
                    onClick={() => setActiveTab(tab)}
                    className={`flex-1 py-2 rounded-lg text-xs font-semibold transition-all capitalize ${
                      activeTab === tab ? "bg-indigo-600 text-white" : "text-gray-500 hover:text-gray-300"
                    }`}
                  >
                    {tab === "overview" ? "✅ Strengths" : tab === "keywords" ? "🔑 Keywords" : tab === "improvements" ? "📈 Improve" : "✏️ Rewrites"}
                  </button>
                ))}
              </div>

              {activeTab === "overview" && (
                <div className="glass rounded-2xl p-5 border border-white/5">
                  <h3 className="font-semibold text-sm text-emerald-400 mb-4">✅ What&apos;s Working</h3>
                  <div className="space-y-3">
                    {feedback.strengths?.map((s, i) => (
                      <div key={i} className="flex gap-3 p-3 bg-emerald-500/5 border border-emerald-500/15 rounded-xl">
                        <span className="text-emerald-500 text-sm mt-0.5">✓</span>
                        <p className="text-sm text-gray-300">{s}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {activeTab === "keywords" && (
                <div className="space-y-4">
                  <div className="glass rounded-2xl p-5 border border-emerald-500/20">
                    <h3 className="font-semibold text-sm text-emerald-400 mb-3">
                      ✅ Keywords Found ({feedback.keywordsFound?.length ?? 0})
                    </h3>
                    <div className="flex flex-wrap gap-2">
                      {feedback.keywordsFound?.map((k) => (
                        <span key={k} className="text-xs px-2.5 py-1 bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 rounded-full">
                          {k}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div className="glass rounded-2xl p-5 border border-red-500/20">
                    <h3 className="font-semibold text-sm text-red-400 mb-3">
                      ❌ Missing Keywords ({feedback.keywordsMissing?.length ?? 0})
                    </h3>
                    <div className="flex flex-wrap gap-2">
                      {feedback.keywordsMissing?.map((k) => (
                        <span key={k} className="text-xs px-2.5 py-1 bg-red-500/10 border border-red-500/20 text-red-400 rounded-full">
                          {k}
                        </span>
                      ))}
                    </div>
                    <p className="text-xs text-gray-600 mt-3">Add these keywords naturally to your resume to improve ATS score.</p>
                  </div>
                </div>
              )}

              {activeTab === "improvements" && (
                <div className="space-y-4">
                  {feedback.improvements?.map((imp, i) => (
                    <div key={i} className="glass rounded-xl p-5 border border-orange-500/20">
                      <div className="text-xs font-bold text-orange-400 uppercase tracking-wide mb-2">
                        {imp.section}
                      </div>
                      <p className="text-sm text-red-300 mb-2">
                        <strong>Issue:</strong> {imp.issue}
                      </p>
                      <p className="text-sm text-emerald-300">
                        <strong>Fix:</strong> {imp.suggestion}
                      </p>
                    </div>
                  ))}
                </div>
              )}

              {activeTab === "rewrites" && (
                <div className="space-y-4">
                  {feedback.rewriteSuggestions?.map((r, i) => (
                    <div key={i} className="glass rounded-xl p-5 border border-white/5">
                      <div className="text-xs text-gray-500 uppercase tracking-wide mb-2 font-medium">
                        Rewrite #{i + 1}
                      </div>
                      <div className="grid sm:grid-cols-2 gap-3">
                        <div className="bg-red-500/5 border border-red-500/15 rounded-lg p-3">
                          <div className="text-xs text-red-400 font-medium mb-1">Before</div>
                          <p className="text-xs text-gray-400 leading-relaxed">{r.original}</p>
                        </div>
                        <div className="bg-emerald-500/5 border border-emerald-500/15 rounded-lg p-3">
                          <div className="text-xs text-emerald-400 font-medium mb-1">After</div>
                          <p className="text-xs text-gray-300 leading-relaxed">{r.improved}</p>
                        </div>
                      </div>
                      <p className="text-xs text-gray-600 mt-2 italic">{r.reason}</p>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex gap-3">
                <button
                  onClick={() => { setPhase("form"); setFeedback(null); }}
                  className="flex-1 bg-emerald-600 hover:bg-emerald-500 text-white font-semibold py-3 rounded-xl transition-all"
                >
                  📄 Review Again
                </button>
                <Link
                  href="/dashboard"
                  className="flex-1 text-center border border-white/10 hover:border-white/20 text-gray-300 font-semibold py-3 rounded-xl transition-all"
                >
                  📊 Dashboard
                </Link>
              </div>
            </div>
          )
        )}
      </div>
    </div>
  );
}
