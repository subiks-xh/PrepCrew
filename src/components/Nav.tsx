"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const navItems = [
  { href: "/dashboard", label: "Dashboard", icon: "📊" },
  { href: "/drill", label: "Drill", icon: "⚡" },
  { href: "/interview", label: "Interview", icon: "🎯" },
  { href: "/resume", label: "Resume", icon: "📄" },
];

export function Nav({ userName }: { userName?: string }) {
  const pathname = usePathname();

  return (
    <nav className="fixed top-0 left-0 right-0 z-50 border-b border-white/5 bg-gray-950/80 backdrop-blur-xl">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 flex items-center justify-between h-14">
        <Link href="/" className="flex items-center gap-2.5 font-bold text-white">
          <span className="text-2xl">🤖</span>
          <span className="text-indigo-400">Prep</span>
          <span>Crew</span>
          <span className="text-xs text-gray-500 font-normal ml-1 hidden sm:block">Multi-Agent Coach</span>
        </Link>

        <div className="flex items-center gap-1">
          {navItems.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                "flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium transition-all",
                pathname === item.href
                  ? "bg-indigo-600 text-white"
                  : "text-gray-400 hover:text-white hover:bg-white/5"
              )}
            >
              <span className="text-base">{item.icon}</span>
              <span className="hidden sm:block">{item.label}</span>
            </Link>
          ))}

          {userName && (
            <div className="ml-3 pl-3 border-l border-white/10 text-sm text-gray-400">
              👤 {userName}
            </div>
          )}
        </div>
      </div>
    </nav>
  );
}
