import { useEffect, useState } from "react";

interface Health {
  service: string;
  status: string;
  llmMode: string;
  issues: string[];
}

/**
 * Step 1 scaffold: confirms the frontend can reach the backend through the Vite
 * proxy. Real screens (dashboard, quiz, interview, resume) arrive in step 7.
 */
export default function App() {
  const [health, setHealth] = useState<Health | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/v1/health")
      .then(async (res) => {
        if (!res.ok) throw new Error(`Backend returned ${res.status}`);
        return (await res.json()) as Health;
      })
      .then((data) => !cancelled && setHealth(data))
      .catch((err: unknown) =>
        !cancelled && setError(err instanceof Error ? err.message : "Could not reach the backend")
      );
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <main className="min-h-screen px-6 py-16">
      <div className="mx-auto max-w-2xl">
        <p className="text-xs font-semibold uppercase tracking-widest text-indigo-400">
          Step 1 — scaffold
        </p>
        <h1 className="mt-2 text-4xl font-black tracking-tight">
          Prep<span className="text-indigo-400">Crew</span>
        </h1>
        <p className="mt-3 text-gray-400">
          Multi-agent placement preparation coach. The frontend, backend API and
          Python agent service are wired together; the agents arrive in the next
          steps.
        </p>

        <section
          aria-live="polite"
          className="mt-8 rounded-2xl border border-white/10 bg-white/[0.04] p-6"
        >
          <h2 className="text-sm font-semibold text-gray-300">Backend connection</h2>
          {error && (
            <p role="alert" className="mt-3 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
              {error}
            </p>
          )}
          {!error && !health && <p className="mt-3 text-sm text-gray-500">Checking…</p>}
          {health && (
            <dl className="mt-3 space-y-1 text-sm">
              <div className="flex justify-between gap-4">
                <dt className="text-gray-500">Status</dt>
                <dd className="font-mono text-emerald-400">{health.status}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-gray-500">LLM mode</dt>
                <dd className="font-mono">{health.llmMode}</dd>
              </div>
              {health.issues.length > 0 && (
                <div className="mt-3 border-t border-white/10 pt-3">
                  <dt className="text-gray-500">Configuration notices</dt>
                  <dd>
                    <ul className="mt-1 list-disc space-y-1 pl-5 text-gray-400">
                      {health.issues.map((issue) => (
                        <li key={issue}>{issue}</li>
                      ))}
                    </ul>
                  </dd>
                </div>
              )}
            </dl>
          )}
        </section>
      </div>
    </main>
  );
}
