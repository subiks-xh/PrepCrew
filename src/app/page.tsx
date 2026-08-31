"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { COMPANIES } from "@/lib/utils";
import { Spinner } from "@/components/ui/Spinner";
import { ErrorBanner } from "@/components/ui/ErrorBanner";
import { useUser } from "@/context/UserContext";

const AGENTS = [
  {
    icon: "🔬",
    name: "Diagnostician",
    tagline: "Knows exactly where you're weak",
    description:
      "Analyzes every quiz answer, tracks patterns over time, and builds a persistent profile of your weak spots. Gets smarter about you every session.",
    color: "from-blue-600/20 to-blue-900/10",
    border: "border-blue-500/20",
    glow: "agent-card-glow-blue",
    badge: "bg-blue-500/20 text-blue-300",
  },
  {
    icon: "⚡",
    name: "Drill Sergeant",
    tagline: "Targets your weaknesses relentlessly",
    description:
      "Auto-picks your worst topics and generates fresh practice questions at the right difficulty — getting harder as you improve. No fluff, just reps.",
    color: "from-red-600/20 to-red-900/10",
    border: "border-red-500/20",
    glow: "agent-card-glow-red",
    badge: "bg-red-500/20 text-red-300",
  },
  {
    icon: "🎯",
    name: "Interviewer",
    tagline: "Runs real mock interview rounds",
    description:
      "Simulates actual placement interviews — asks intelligent follow-ups, reads your answers, probes your weak areas. Gives structured feedback at the end.",
    color: "from-purple-600/20 to-purple-900/10",
    border: "border-purple-500/20",
    glow: "agent-card-glow-purple",
    badge: "bg-purple-500/20 text-purple-300",
  },
  {
    icon: "📄",
    name: "Resume Reviewer",
    tagline: "Scores your resume vs the actual JD",
    description:
      "Paste your resume and the JD — get ATS score, missing keywords, section-level rewrites, and specific suggestions for your target company.",
    color: "from-emerald-600/20 to-emerald-900/10",
    border: "border-emerald-500/20",
    glow: "agent-card-glow-emerald",
    badge: "bg-emerald-500/20 text-emerald-300",
  },
];

export default function HomePage() {
  const router = useRouter();
  const { user, isLoading, signIn } = useUser();
  const [step, setStep] = useState<"landing" | "signup">("landing");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [selectedCompanies, setSelectedCompanies] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  // Already signed in? Skip the landing page. `?next=` is where the middleware
  // sent them from when their session was missing.
  useEffect(() => {
    if (isLoading || !user) return;
    const params = new URLSearchParams(window.location.search);
    const next = params.get("next");
    const allowed = ["/dashboard", "/drill", "/interview", "/resume"];
    router.replace(next && allowed.includes(next) ? next : "/dashboard");
  }, [user, isLoading, router]);

  const toggleCompany = (c: string) => {
    setSelectedCompanies((prev) =>
      prev.includes(c) ? prev.filter((x) => x !== c) : [...prev, c]
    );
  };

  const handleStart = async () => {
    if (!name.trim() || !email.trim()) {
      setError("Name and email are required.");
      return;
    }
    setLoading(true);
    setError("");
    try {
      await signIn({
        name: name.trim(),
        email: email.trim(),
        targetCompanies: selectedCompanies,
      });
      router.push("/dashboard");
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-gray-950 text-white relative overflow-hidden">
      {/* Background */}
      <div
        className="absolute inset-0 bg-cover bg-center opacity-10"
        style={{ backgroundImage: "url('/hero-bg.jpg')" }}
      />
      <div className="absolute inset-0 bg-gradient-to-br from-gray-950 via-gray-950/95 to-indigo-950/40" />

      {/* Grid overlay */}
      <div
        className="absolute inset-0 opacity-[0.03]"
        style={{
          backgroundImage: "linear-gradient(#fff 1px, transparent 1px), linear-gradient(90deg, #fff 1px, transparent 1px)",
          backgroundSize: "40px 40px",
        }}
      />

      <div className="relative z-10">
        {/* Nav */}
        <nav className="flex items-center justify-between px-6 py-5 max-w-7xl mx-auto">
          <div className="flex items-center gap-2 font-bold text-xl">
            <span className="text-2xl">🤖</span>
            <span className="text-indigo-400">Prep</span>
            <span>Crew</span>
          </div>
          <button
            onClick={() => setStep("signup")}
            className="text-sm text-gray-400 hover:text-white border border-white/10 px-4 py-1.5 rounded-lg hover:border-white/20 transition-all"
          >
            Get Started →
          </button>
        </nav>

        {step === "landing" ? (
          <>
            {/* Hero */}
            <div className="max-w-5xl mx-auto px-6 pt-16 pb-12 text-center">
              <div className="inline-flex items-center gap-2 bg-indigo-500/10 border border-indigo-500/20 text-indigo-300 text-xs font-semibold px-4 py-1.5 rounded-full mb-8">
                <span className="w-1.5 h-1.5 bg-indigo-400 rounded-full animate-pulse" />
                Multi-Agent Placement Prep System
              </div>

              <h1 className="text-5xl sm:text-6xl font-black mb-6 leading-tight tracking-tight">
                Your Personal
                <br />
                <span className="text-transparent bg-clip-text bg-gradient-to-r from-indigo-400 via-purple-400 to-pink-400">
                  AI Placement Crew
                </span>
              </h1>

              <p className="text-xl text-gray-400 max-w-2xl mx-auto mb-10 leading-relaxed">
                Not just a chatbot. Four specialized agents that know your weak spots, drill you daily, 
                run real mock interviews, and rewrite your resume — all sharing memory and working together.
              </p>

              <div className="flex flex-col sm:flex-row gap-4 justify-center">
                <button
                  onClick={() => setStep("signup")}
                  className="bg-indigo-600 hover:bg-indigo-500 text-white font-semibold px-8 py-3.5 rounded-xl transition-all hover:shadow-lg hover:shadow-indigo-500/25"
                >
                  Start Prepping Free →
                </button>
                <button
                  onClick={() => document.getElementById("agents")?.scrollIntoView({ behavior: "smooth" })}
                  className="border border-white/10 hover:border-white/20 text-gray-300 hover:text-white font-medium px-8 py-3.5 rounded-xl transition-all"
                >
                  Meet the Crew
                </button>
              </div>
            </div>

            {/* Stats strip */}
            <div className="max-w-4xl mx-auto px-6 mb-20">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                {[
                  { n: "4", label: "Specialized Agents" },
                  { n: "∞", label: "Adaptive Questions" },
                  { n: "10+", label: "Target Companies" },
                  { n: "🧠", label: "Persistent Memory" },
                ].map((s) => (
                  <div key={s.label} className="glass rounded-xl p-4 text-center">
                    <div className="text-2xl font-black text-indigo-400 mb-1">{s.n}</div>
                    <div className="text-xs text-gray-500">{s.label}</div>
                  </div>
                ))}
              </div>
            </div>

            {/* Agents */}
            <div id="agents" className="max-w-6xl mx-auto px-6 pb-20">
              <div className="text-center mb-12">
                <h2 className="text-3xl font-bold mb-3">Meet Your Crew</h2>
                <p className="text-gray-500">
                  Four agents, one shared memory, one goal: getting you placed.
                </p>
              </div>

              <div className="grid sm:grid-cols-2 gap-5">
                {AGENTS.map((agent) => (
                  <div
                    key={agent.name}
                    className={`relative rounded-2xl bg-gradient-to-br ${agent.color} border ${agent.border} p-6 ${agent.glow} transition-all hover:-translate-y-0.5`}
                  >
                    <div className="flex items-start gap-4">
                      <div className="text-4xl">{agent.icon}</div>
                      <div className="flex-1">
                        <div className="flex items-center gap-2 mb-1">
                          <h3 className="font-bold text-lg">{agent.name}</h3>
                          <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${agent.badge}`}>
                            Agent
                          </span>
                        </div>
                        <p className="text-sm font-medium text-gray-300 mb-2">{agent.tagline}</p>
                        <p className="text-sm text-gray-500 leading-relaxed">{agent.description}</p>
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {/* Shared memory callout */}
              <div className="mt-8 glass rounded-2xl p-6 border border-indigo-500/20">
                <div className="flex items-start gap-4">
                  <div className="text-3xl">🧠</div>
                  <div>
                    <h3 className="font-bold text-indigo-300 mb-1">Shared Memory — the &ldquo;crew&rdquo; part</h3>
                    <p className="text-sm text-gray-400 leading-relaxed">
                      When the Diagnostician finds you&rsquo;re weak in Dynamic Programming, the Drill Sergeant 
                      automatically prioritizes DP questions next session, and the Interviewer will probe DP 
                      during your mock interview. All four agents read from the same persistent weak-area profile 
                      that evolves over weeks — not just per session.
                    </p>
                  </div>
                </div>
              </div>
            </div>

            {/* CTA */}
            <div className="text-center pb-24 px-6">
              <button
                onClick={() => setStep("signup")}
                className="bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-500 hover:to-purple-500 text-white font-bold px-10 py-4 rounded-2xl text-lg transition-all hover:shadow-2xl hover:shadow-indigo-500/30"
              >
                Start Your Prep Journey →
              </button>
              <p className="text-gray-600 text-sm mt-3">Free. No signup friction. Just start prepping.</p>
            </div>
          </>
        ) : (
          /* Signup Form */
          <div className="max-w-lg mx-auto px-6 pt-16 pb-24">
            <div className="glass rounded-2xl p-8 border border-white/10">
              <div className="text-center mb-8">
                <div className="text-4xl mb-3">🚀</div>
                <h2 className="text-2xl font-bold mb-2">Set Up Your Profile</h2>
                <p className="text-gray-500 text-sm">
                  Takes 30 seconds. The crew will personalize everything to you.
                </p>
              </div>

              <div className="space-y-4 mb-6">
                <div>
                  <label className="text-sm font-medium text-gray-300 mb-1.5 block">Your Name</label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Arjun Kumar"
                    className="w-full bg-gray-900 border border-white/10 rounded-xl px-4 py-3 text-white placeholder-gray-600 focus:outline-none focus:border-indigo-500/50 focus:ring-1 focus:ring-indigo-500/30 transition-all"
                  />
                </div>
                <div>
                  <label className="text-sm font-medium text-gray-300 mb-1.5 block">Email</label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="your@email.com"
                    className="w-full bg-gray-900 border border-white/10 rounded-xl px-4 py-3 text-white placeholder-gray-600 focus:outline-none focus:border-indigo-500/50 focus:ring-1 focus:ring-indigo-500/30 transition-all"
                  />
                </div>

                <div>
                  <label className="text-sm font-medium text-gray-300 mb-2 block">
                    Target Companies{" "}
                    <span className="text-gray-600 font-normal">(select all that apply)</span>
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {COMPANIES.map((c) => (
                      <button
                        key={c}
                        onClick={() => toggleCompany(c)}
                        className={`text-xs px-3 py-1.5 rounded-full border transition-all font-medium ${
                          selectedCompanies.includes(c)
                            ? "bg-indigo-600 border-indigo-500 text-white"
                            : "border-white/10 text-gray-400 hover:border-white/20 hover:text-gray-300"
                        }`}
                      >
                        {c}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <ErrorBanner message={error || null} onDismiss={() => setError("")} className="mb-4" />

              <button
                onClick={handleStart}
                disabled={loading}
                className="w-full bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed text-white font-semibold py-3.5 rounded-xl transition-all flex items-center justify-center gap-2"
              >
                {loading ? <Spinner size="sm" /> : null}
                {loading ? "Setting up your crew..." : "Launch My Crew →"}
              </button>

              <p className="text-center text-xs text-gray-600 mt-4">
                Already set up?{" "}
                <button
                  onClick={() => router.push("/dashboard")}
                  className="text-indigo-400 hover:underline"
                >
                  Go to dashboard
                </button>
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
