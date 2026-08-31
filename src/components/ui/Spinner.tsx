"use client";

export function Spinner({ size = "md", className = "" }: { size?: "sm" | "md" | "lg"; className?: string }) {
  const sizes = { sm: "h-4 w-4", md: "h-6 w-6", lg: "h-10 w-10" };
  return (
    <div
      className={`${sizes[size]} animate-spin rounded-full border-2 border-gray-600 border-t-indigo-400 ${className}`}
    />
  );
}
