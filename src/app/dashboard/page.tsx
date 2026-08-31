"use client";

import { useEffect, useState, useCallback } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  RadarChart,
  PolarGrid,
  PolarAngleAxis,
  Radar,
  BarChart,
  Bar,
  Cell,
} from "recharts";
import { Nav } from "@/components/Nav";
import { Spinner } from "@/components/ui/Spinner";
import { weaknessToLabel, weaknessToColor } from "@/lib/utils";

interface DashboardData {
  stats: {
    totalQuizzes: number;
    completedQuizzes: number;
    avgQuizScore: number;
    totalInterviews: number;
    completedInterviews: number;
    avgInterviewScore: number;
    weakAreasCount: number;
    topWeakArea: string;
  };
  scoreTrend: Array<{ session: number; score: number; topic: string; date: string | null }>;
  radarData: Array<{ topic: string; fullTopic: string; weakness: number; attempts: number }>;
  topWeakAreas: Array<{
    id: number;
    topic: string;
    subtopic: string;
    weaknessScore: number | null;
    attemptCount: number | null;
    correctCount: number | null;
  }>;
  recentActivity: Array<{
    id: number;
    activityType: string;
    description: string;
    createdAt: string;
  }>;
  recentInterviews: Array<{
    id: number;
    targetCompany: string;
    interviewType: string;
    overallScore: number | null;
    completed: boolean | null;
    createdAt: string;
  }>;
}

const activityIcon: Record<string, string> = {
  diagnostician_analysis: "🔬",
  drill_generated: "⚡",
  interview_started: "🎯",
  resume_reviewed: "📄",
};

export default function DashboardPage() {
  const router = useRouter();
  const [user, setUser] = useState<{ id: number; name: string } | null>(null);
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (uid: number) => {
    const res = await fetch(`/api/dashboard?userId=${uid}`);
    if (res.ok) setData(await res.json());
    setLoading(false);
  }, []);

  useEffect(() => {
    const stored = localStorage.getItem("prepcrew_user");
    if (!stored) { router.push("/"); return; }
    const u = JSON.parse(stored);
    setUser(u);
    load(u.id);
  }, [router, load]);

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-950 flex items-center justify-center">
        <Spinner size="lg" />
      </div>
    );
  }

  const stats = data?.stats;

  return (
    <div className="min-h-screen bg-gray-950 text-white">
      <Nav userName={user?.name} />
      <div className="max-w-7xl mx-auto px-4 sm:px-6 pt-20 pb-12">
        {/* Header */}
        <div className="flex items-start justify-between mb-8">
          <div>
            <h1 className="text-2xl font-bold">
              Hey {user?.name?.split(" ")[0]} 👋
            </h1>
            <p className="text-gray-500 mt-1 text-sm">
              {stats?.weakAreasCount === 0
                ? "Start with a drill session to build your profile."
                : `Your crew has identified ${stats?.weakAreasCount} areas to work on. Keep drilling.`}
            </p>
          </div>
          <div className="flex gap-3">
            <Link
              href="/drill"
              className="bg-red-600 hover:bg-red-500 text-white text-sm font-semibold px-4 py-2 rounded-lg transition-all flex items-center gap-1.5"
            >
              ⚡ Quick Drill
            </Link>
            <Link
              href="/interview"
              className="bg-purple-600 hover:bg-purple-500 text-white text-sm font-semibold px-4 py-2 rounded-lg transition-all flex items-center gap-1.5"
            >
              🎯 Mock Interview
            </Link>
          </div>
        </div>

        {/* Stats cards */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-8">
          {[
            {
              label: "Quizzes Done",
              value: stats?.completedQuizzes ?? 0,
              sub: `of ${stats?.totalQuizzes ?? 0} total`,
              icon: "⚡",
              color: "text-red-400",
            },
            {
              label: "Avg Quiz Score",
              value: `${stats?.avgQuizScore ?? 0}%`,
              sub: "across all sessions",
              icon: "📊",
              color: "text-blue-400",
            },
            {
              label: "Mock Interviews",
              value: stats?.completedInterviews ?? 0,
              sub: `avg score ${stats?.avgInterviewScore ?? 0}/10`,
              icon: "🎯",
              color: "text-purple-400",
            },
            {
              label: "Weak Areas",
              value: stats?.weakAreasCount ?? 0,
              sub: `Top: ${stats?.topWeakArea?.substring(0, 18) ?? "None"}`,
              icon: "🔬",
              color: "text-orange-400",
            },
          ].map((s) => (
            <div key={s.label} className="glass rounded-xl p-4 border border-white/5">
              <div className={`text-2xl mb-1 ${s.color}`}>{s.icon}</div>
              <div className="text-2xl font-black text-white">{s.value}</div>
              <div className="text-xs text-gray-500 mt-0.5">{s.label}</div>
              <div className="text-xs text-gray-600 mt-1">{s.sub}</div>
            </div>
          ))}
        </div>

        <div className="grid lg:grid-cols-3 gap-6 mb-6">
          {/* Score Trend */}
          <div className="lg:col-span-2 glass rounded-xl p-5 border border-white/5">
            <h2 className="font-semibold text-sm text-gray-300 mb-4">📈 Quiz Score Trend</h2>
            {data?.scoreTrend && data.scoreTrend.length > 0 ? (
              <ResponsiveContainer width="100%" height={200}>
                <LineChart data={data.scoreTrend}>
                  <XAxis dataKey="session" tick={{ fill: "#6b7280", fontSize: 11 }} axisLine={false} tickLine={false} label={{ value: "Session", position: "insideBottom", fill: "#6b7280", fontSize: 11 }} />
                  <YAxis domain={[0, 100]} tick={{ fill: "#6b7280", fontSize: 11 }} axisLine={false} tickLine={false} />
                  <Tooltip
                    contentStyle={{ background: "#111827", border: "1px solid #1f2937", borderRadius: "8px", fontSize: "12px" }}
                    labelStyle={{ color: "#9ca3af" }}
                    formatter={(v) => [`${v}%`, "Score"]}
                  />
                  <Line type="monotone" dataKey="score" stroke="#6366f1" strokeWidth={2} dot={{ fill: "#6366f1", r: 4 }} activeDot={{ r: 6 }} />
                </LineChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-[200px] flex flex-col items-center justify-center text-gray-600">
                <div className="text-4xl mb-3">📊</div>
                <p className="text-sm">No quiz data yet.</p>
                <Link href="/drill" className="text-indigo-400 text-xs mt-2 hover:underline">Start your first drill →</Link>
              </div>
            )}
          </div>

          {/* Weak Areas Radar */}
          <div className="glass rounded-xl p-5 border border-white/5">
            <h2 className="font-semibold text-sm text-gray-300 mb-4">🎯 Weakness Radar</h2>
            {data?.radarData && data.radarData.length > 0 ? (
              <ResponsiveContainer width="100%" height={200}>
                <RadarChart data={data.radarData}>
                  <PolarGrid stroke="#1f2937" />
                  <PolarAngleAxis dataKey="topic" tick={{ fill: "#6b7280", fontSize: 9 }} />
                  <Radar name="Weakness" dataKey="weakness" stroke="#f97316" fill="#f97316" fillOpacity={0.2} strokeWidth={2} />
                </RadarChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-[200px] flex flex-col items-center justify-center text-gray-600">
                <div className="text-4xl mb-3">🎯</div>
                <p className="text-sm text-center">Complete some quizzes to see your radar.</p>
              </div>
            )}
          </div>
        </div>

        <div className="grid lg:grid-cols-3 gap-6">
          {/* Top weak areas */}
          <div className="glass rounded-xl p-5 border border-white/5">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-semibold text-sm text-gray-300">🔬 Top Weak Areas</h2>
              <Link href="/drill" className="text-xs text-indigo-400 hover:underline">Drill now →</Link>
            </div>
            {data?.topWeakAreas && data.topWeakAreas.length > 0 ? (
              <div className="space-y-3">
                {data.topWeakAreas.map((area) => (
                  <div key={area.id}>
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-xs text-gray-300 font-medium">{area.subtopic}</span>
                      <span className="text-xs text-gray-500">
                        {weaknessToLabel(area.weaknessScore ?? 0)}
                      </span>
                    </div>
                    <div className="h-1.5 bg-gray-800 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${weaknessToColor(area.weaknessScore ?? 0)}`}
                        style={{ width: `${(area.weaknessScore ?? 0) * 100}%` }}
                      />
                    </div>
                    <div className="text-xs text-gray-600 mt-0.5">
                      {area.correctCount}/{area.attemptCount} correct
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-gray-600 text-center py-6">No data yet.</p>
            )}
          </div>

          {/* Recent Interviews */}
          <div className="glass rounded-xl p-5 border border-white/5">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-semibold text-sm text-gray-300">🎯 Recent Interviews</h2>
              <Link href="/interview" className="text-xs text-indigo-400 hover:underline">New session →</Link>
            </div>
            {data?.recentInterviews && data.recentInterviews.length > 0 ? (
              <div className="space-y-3">
                {data.recentInterviews.map((i) => (
                  <div key={i.id} className="flex items-center justify-between p-3 bg-gray-900/50 rounded-lg">
                    <div>
                      <div className="text-sm font-medium text-gray-200">{i.targetCompany}</div>
                      <div className="text-xs text-gray-500 capitalize">{i.interviewType}</div>
                    </div>
                    <div className="text-right">
                      {i.completed ? (
                        <div className="text-sm font-bold text-indigo-400">
                          {i.overallScore?.toFixed(1) ?? "—"}/10
                        </div>
                      ) : (
                        <div className="text-xs text-yellow-500 bg-yellow-500/10 px-2 py-0.5 rounded-full">
                          In progress
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center py-6 text-gray-600">
                <div className="text-3xl mb-2">🎯</div>
                <p className="text-xs text-center">No interviews yet. Try a mock round!</p>
              </div>
            )}
          </div>

          {/* Activity Feed */}
          <div className="glass rounded-xl p-5 border border-white/5">
            <h2 className="font-semibold text-sm text-gray-300 mb-4">⏱ Recent Activity</h2>
            {data?.recentActivity && data.recentActivity.length > 0 ? (
              <div className="space-y-2.5">
                {data.recentActivity.slice(0, 7).map((a) => (
                  <div key={a.id} className="flex items-start gap-2.5">
                    <div className="text-base mt-0.5">
                      {activityIcon[a.activityType] ?? "📌"}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-xs text-gray-300 leading-relaxed">{a.description}</p>
                      <p className="text-xs text-gray-600 mt-0.5">
                        {new Date(a.createdAt).toLocaleString("en-IN", { dateStyle: "short", timeStyle: "short" })}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center py-6 text-gray-600">
                <div className="text-3xl mb-2">📋</div>
                <p className="text-xs text-center">Your activity will appear here.</p>
              </div>
            )}
          </div>
        </div>

        {/* Quick agent shortcuts */}
        <div className="mt-6 grid grid-cols-2 sm:grid-cols-4 gap-4">
          {[
            { href: "/drill", icon: "⚡", label: "Drill Sergeant", sub: "Practice questions", color: "border-red-500/20 hover:border-red-500/40" },
            { href: "/interview", icon: "🎯", label: "Mock Interview", sub: "Full round simulation", color: "border-purple-500/20 hover:border-purple-500/40" },
            { href: "/resume", icon: "📄", label: "Resume Review", sub: "ATS score + fixes", color: "border-emerald-500/20 hover:border-emerald-500/40" },
            { href: "/drill?auto=true", icon: "🔬", label: "Auto Drill", sub: "AI picks your worst topic", color: "border-blue-500/20 hover:border-blue-500/40" },
          ].map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className={`glass border rounded-xl p-4 transition-all hover:-translate-y-0.5 ${item.color}`}
            >
              <div className="text-2xl mb-2">{item.icon}</div>
              <div className="text-sm font-semibold text-gray-200">{item.label}</div>
              <div className="text-xs text-gray-500 mt-0.5">{item.sub}</div>
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}
