import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api } from "../api/client";
import type { Dashboard as DashboardData, WeakArea } from "../api/types";
import { Card, Empty } from "../components/Card";

export function Dashboard() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api<DashboardData>("/api/v1/dashboard")
      .then((result) => !cancelled && setData(result))
      .catch((err: unknown) => !cancelled && setError(err instanceof Error ? err.message : "Failed to load"));
    return () => {
      cancelled = true;
    };
  }, []);

  if (error) return <p role="alert" className="text-sm text-red-300">{error}</p>;
  if (!data) return <p className="text-sm text-gray-500">Loading your dashboard…</p>;

  const stats = data.stats;

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold">Dashboard</h1>
        <p className="mt-1 text-sm text-gray-500">Where you stand, and what the crew wants you to work on next.</p>
      </header>

      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Quizzes completed" value={stats.completedQuizzes} />
        <Stat label="Average score" value={`${stats.avgQuizScore}%`} />
        <Stat label="Interviews" value={stats.completedInterviews} />
        <Stat label="Best ATS score" value={`${stats.bestAtsScore}%`} />
      </dl>

      <Card
        title="Weak areas"
        subtitle="Narrow enough to drill directly. Red means the crew will target it next."
        actions={
          <Link to="/drill" className="rounded-lg bg-indigo-500 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-400">
            Start a drill
          </Link>
        }
      >
        {data.topWeakAreas.length === 0 ? (
          <Empty message="No weak areas recorded yet. Run a drill to generate questions, then submit them for a diagnosis." />
        ) : (
          <ul className="space-y-3">
            {data.topWeakAreas.map((area) => (
              <WeakAreaRow key={area.id} area={area} />
            ))}
          </ul>
        )}
      </Card>

      <Card title="Score trend" subtitle="Your last 15 completed sessions">
        {data.scoreTrend.length === 0 ? (
          <Empty message="No completed sessions yet." />
        ) : (
          <div className="h-56" role="img" aria-label="Line chart of quiz scores over time">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data.scoreTrend} margin={{ top: 8, right: 8, bottom: 0, left: -20 }}>
                <defs>
                  <linearGradient id="score" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#818cf8" stopOpacity={0.5} />
                    <stop offset="100%" stopColor="#818cf8" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#ffffff14" />
                <XAxis dataKey="topic" tick={{ fill: "#9ca3af", fontSize: 11 }} tickLine={false} />
                <YAxis domain={[0, 100]} tick={{ fill: "#9ca3af", fontSize: 11 }} tickLine={false} />
                <Tooltip
                  contentStyle={{ background: "#111827", border: "1px solid #ffffff1f", borderRadius: 8, fontSize: 12 }}
                  labelStyle={{ color: "#e5e7eb" }}
                />
                <Area type="monotone" dataKey="score" stroke="#818cf8" fill="url(#score)" strokeWidth={2} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
      </Card>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string | number | null | undefined }) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
      <dt className="text-xs text-gray-500">{label}</dt>
      <dd className="mt-1 text-2xl font-bold text-gray-100">{value ?? "—"}</dd>
    </div>
  );
}

function WeakAreaRow({ area }: { area: WeakArea }) {
  const pct = Math.round(area.mastery * 100);
  const delta = area.mastery - area.prevMastery;
  const tone = delta > 0.03 ? "text-emerald-400" : delta < -0.03 ? "text-red-400" : "text-gray-500";
  const arrow = delta > 0.03 ? "↑" : delta < -0.03 ? "↓" : "→";

  return (
    <li>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm font-medium text-gray-200">
          {area.topic}: <span className="text-gray-400">{area.subtopic}</span>
        </p>
        <p className="text-xs text-gray-500">
          <span className="font-semibold text-gray-300">{pct}%</span> mastery{" "}
          <span className={tone} aria-label={delta > 0 ? "improving" : delta < 0 ? "regressing" : "steady"}>
            {arrow}
          </span>
        </p>
      </div>
      <div
        className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-white/10"
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={`${area.topic} ${area.subtopic} mastery`}
      >
        <div
          className={`h-full rounded-full ${pct < 40 ? "bg-red-400" : pct < 70 ? "bg-amber-400" : "bg-emerald-400"}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </li>
  );
}
