import type { JobStatus } from "../api/jobs";

const LABEL: Record<JobStatus, string> = {
  queued: "Waiting for an agent to pick this up…",
  active: "Agent is working…",
  completed: "Done",
  failed: "Failed",
};

/**
 * Visible progress for every agent call.
 *
 * A bare spinner for 30 seconds reads as a hang. Naming the state — queued,
 * working — is what makes the wait legible, and aria-live announces it without
 * the screen-reader user having to ask.
 */
export function AgentProgress({
  status,
  agent,
  error,
}: {
  status: JobStatus | null;
  agent: string;
  error?: string | null;
}) {
  if (!status && !error) return null;

  return (
    <div aria-live="polite" aria-busy={status === "queued" || status === "active"} className="mt-4">
      {error ? (
        <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
          {error}
        </p>
      ) : (
        <div className="flex items-center gap-3 rounded-lg border border-white/10 bg-white/[0.04] px-4 py-3">
          {status !== "completed" && (
            <span
              aria-hidden="true"
              className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-indigo-400 border-t-transparent"
            />
          )}
          <span className="text-sm text-gray-300">
            <span className="font-semibold text-indigo-300">{agent}</span> — {status ? LABEL[status] : ""}
          </span>
        </div>
      )}
    </div>
  );
}
