"use client";

import { cn } from "@/lib/utils";

/**
 * Inline error banner that shows the message the API actually returned, so a
 * student sees "GROQ_API_KEY is not set" rather than "Something went wrong".
 */
export function ErrorBanner({
  message,
  onDismiss,
  className,
}: {
  message: string | null;
  onDismiss?: () => void;
  className?: string;
}) {
  if (!message) return null;

  return (
    <div
      role="alert"
      className={cn(
        "rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300 flex items-start gap-3",
        className
      )}
    >
      <span aria-hidden>⚠️</span>
      <span className="flex-1 break-words">{message}</span>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss error"
          className="text-red-400 hover:text-red-200 transition-colors"
        >
          ✕
        </button>
      )}
    </div>
  );
}
