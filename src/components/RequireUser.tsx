"use client";

import { useEffect, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useUser } from "@/context/UserContext";
import { Spinner } from "@/components/ui/Spinner";

/**
 * Gate for the app pages. The middleware already redirects visitors with no
 * session cookie; this covers the case where the cookie is present but invalid
 * or expired, which only the server can decide.
 */
export function RequireUser({ children }: { children: ReactNode }) {
  const { user, isLoading } = useUser();
  const router = useRouter();

  useEffect(() => {
    if (!isLoading && !user) router.replace("/");
  }, [isLoading, user, router]);

  if (isLoading || !user) {
    return (
      <div className="min-h-screen bg-gray-950 flex flex-col items-center justify-center gap-4">
        <Spinner size="lg" />
        <p className="text-sm text-gray-500">Checking your session…</p>
      </div>
    );
  }

  return <>{children}</>;
}
