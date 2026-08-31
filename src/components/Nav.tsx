"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { cn } from "@/lib/utils";
import { useUser } from "@/context/UserContext";

const navItems = [
  { href: "/dashboard", label: "Dashboard", icon: "📊" },
  { href: "/drill", label: "Drill", icon: "⚡" },
  { href: "/interview", label: "Interview", icon: "🎯" },
  { href: "/resume", label: "Resume", icon: "📄" },
];

export function Nav() {
  const pathname = usePathname();
  const router = useRouter();
  const { user, signOut } = useUser();

  const handleSignOut = async () => {
    await signOut();
    router.push("/");
    router.refresh();
  };

  return (
    <nav className="fixed top-0 left-0 right-0 z-50 border-b border-white/5 bg-gray-950/80 backdrop-blur-xl">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 flex items-center justify-between h-14">
        <Link href="/" className="flex items-center gap-2.5 font-bold text-white">
          <span className="text-2xl">🤖</span>
          <span className="text-indigo-400">Prep</span>
          <span>Crew</span>
          <span className="text-xs text-gray-500 font-normal ml-1 hidden md:block">
            Multi-Agent Coach
          </span>
        </Link>

        <div className="flex items-center gap-1">
          {navItems.map((item) => {
            const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium transition-all",
                  active ? "bg-indigo-600 text-white" : "text-gray-400 hover:text-white hover:bg-white/5"
                )}
              >
                <span className="text-base" aria-hidden>
                  {item.icon}
                </span>
                <span className="hidden sm:block">{item.label}</span>
              </Link>
            );
          })}

          {user && (
            <div className="ml-2 pl-3 border-l border-white/10 flex items-center gap-2">
              <span className="text-sm text-gray-400 hidden sm:inline" title={user.email}>
                👤 {user.name.split(" ")[0]}
              </span>
              <button
                type="button"
                onClick={handleSignOut}
                className="text-xs text-gray-500 hover:text-white transition-colors px-2 py-1 rounded-md hover:bg-white/5"
              >
                Sign out
              </button>
            </div>
          )}
        </div>
      </div>
    </nav>
  );
}
