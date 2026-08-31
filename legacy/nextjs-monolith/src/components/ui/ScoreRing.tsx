"use client";

export function ScoreRing({
  score,
  size = 80,
  label,
  color,
}: {
  score: number;
  size?: number;
  label?: string;
  color?: string;
}) {
  const r = (size / 2) * 0.8;
  const c = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(100, score));
  const offset = c - (pct / 100) * c;

  const strokeColor =
    color ??
    (pct >= 70 ? "#10b981" : pct >= 50 ? "#f59e0b" : pct >= 30 ? "#f97316" : "#ef4444");

  return (
    <div className="flex flex-col items-center gap-1">
      <svg width={size} height={size} className="rotate-[-90deg]">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="#1f2937"
          strokeWidth={size * 0.1}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={strokeColor}
          strokeWidth={size * 0.1}
          strokeDasharray={c}
          strokeDashoffset={offset}
          strokeLinecap="round"
          style={{ transition: "stroke-dashoffset 0.8s ease" }}
        />
      </svg>
      <div className="text-center -mt-1" style={{ marginTop: `-${size * 0.6}px`, position: "relative", zIndex: 1, width: size, height: size * 0.6, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center" }}>
        <div className="text-white font-bold" style={{ fontSize: size * 0.22 }}>{pct}%</div>
        {label && <div className="text-gray-400" style={{ fontSize: size * 0.12 }}>{label}</div>}
      </div>
    </div>
  );
}
