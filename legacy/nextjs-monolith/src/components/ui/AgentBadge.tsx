"use client";

import { cn } from "@/lib/utils";

type Agent = "diagnostician" | "drill" | "interviewer" | "resume";

const agentConfig: Record<Agent, { label: string; icon: string; color: string; bg: string }> = {
  diagnostician: {
    label: "Diagnostician",
    icon: "🔬",
    color: "text-blue-400",
    bg: "bg-blue-500/10 border-blue-500/30",
  },
  drill: {
    label: "Drill Sergeant",
    icon: "⚡",
    color: "text-red-400",
    bg: "bg-red-500/10 border-red-500/30",
  },
  interviewer: {
    label: "Interviewer",
    icon: "🎯",
    color: "text-purple-400",
    bg: "bg-purple-500/10 border-purple-500/30",
  },
  resume: {
    label: "Resume Reviewer",
    icon: "📄",
    color: "text-emerald-400",
    bg: "bg-emerald-500/10 border-emerald-500/30",
  },
};

export function AgentBadge({ agent, className }: { agent: Agent; className?: string }) {
  const cfg = agentConfig[agent];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border",
        cfg.bg,
        cfg.color,
        className
      )}
    >
      <span>{cfg.icon}</span>
      {cfg.label}
    </span>
  );
}
