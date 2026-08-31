import { NavLink, useNavigate } from "react-router-dom";
import type { ReactNode } from "react";
import { signOut } from "../api/client";

const links = [
  { to: "/", label: "Dashboard", end: true },
  { to: "/drill", label: "Drill" },
  { to: "/interview", label: "Interview" },
  { to: "/resume", label: "Resume" },
];

export function Layout({ children, userName }: { children: ReactNode; userName?: string }) {
  const navigate = useNavigate();

  return (
    <div className="min-h-screen">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded focus:bg-indigo-500 focus:px-4 focus:py-2"
      >
        Skip to content
      </a>

      <header className="sticky top-0 z-40 border-b border-white/10 bg-gray-950/85 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center gap-4 px-4 py-3 sm:px-6">
          <span className="text-lg font-black tracking-tight">
            Prep<span className="text-indigo-400">Crew</span>
          </span>
          <nav aria-label="Main" className="flex flex-1 items-center gap-1 overflow-x-auto">
            {links.map((link) => (
              <NavLink
                key={link.to}
                to={link.to}
                end={link.end}
                className={({ isActive }) =>
                  `rounded-lg px-3 py-1.5 text-sm font-medium whitespace-nowrap transition ${
                    isActive ? "bg-indigo-500/15 text-indigo-300" : "text-gray-400 hover:bg-white/5 hover:text-gray-200"
                  }`
                }
              >
                {link.label}
              </NavLink>
            ))}
          </nav>
          {userName && <span className="hidden text-sm text-gray-500 sm:block">{userName}</span>}
          <button
            type="button"
            onClick={() => {
              signOut();
              navigate("/login");
            }}
            className="rounded-lg border border-white/10 px-3 py-1.5 text-sm text-gray-400 hover:text-gray-200"
          >
            Sign out
          </button>
        </div>
      </header>

      <main id="main" className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        {children}
      </main>
    </div>
  );
}
