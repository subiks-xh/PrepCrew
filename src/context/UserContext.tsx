"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

export interface User {
  id: number;
  name: string;
  email: string;
  targetCompanies: string[];
  createdAt: string;
}

interface UserContextType {
  user: User | null;
  /** `true` until the first `/api/auth/me` round trip resolves. */
  isLoading: boolean;
  signIn: (input: { name: string; email: string; targetCompanies: string[] }) => Promise<User>;
  signOut: () => Promise<void>;
  refresh: () => Promise<void>;
}

const UserContext = createContext<UserContextType>({
  user: null,
  isLoading: true,
  signIn: async () => {
    throw new Error("UserProvider is missing — wrap the app in <UserProvider>");
  },
  signOut: async () => {},
  refresh: async () => {},
});

/**
 * Session state lives in an httpOnly cookie. This context only mirrors the
 * public user object for rendering and reconciles it with the server on mount,
 * so the browser never holds an identity the server has not confirmed.
 */
export function UserProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/auth/me", { cache: "no-store" });
      if (!res.ok) throw new Error("session lookup failed");
      const data = (await res.json()) as { user: User | null };
      setUser(data.user);
    } catch {
      setUser(null);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    // Deferred a tick so the fetch's setState lands outside the effect body.
    const timer = setTimeout(() => void refresh(), 0);
    return () => clearTimeout(timer);
  }, [refresh]);

  const signIn = useCallback(
    async (input: { name: string; email: string; targetCompanies: string[] }) => {
      const res = await fetch("/api/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      const body = (await res.json().catch(() => null)) as
        | { user?: User; error?: { message?: string } }
        | null;

      if (!res.ok || !body?.user) {
        throw new Error(body?.error?.message ?? "Could not create your profile. Please try again.");
      }

      setUser(body.user);
      setIsLoading(false);
      return body.user;
    },
    []
  );

  const signOut = useCallback(async () => {
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      setUser(null);
    }
  }, []);

  const value = useMemo(
    () => ({ user, isLoading, signIn, signOut, refresh }),
    [user, isLoading, signIn, signOut, refresh]
  );

  return <UserContext.Provider value={value}>{children}</UserContext.Provider>;
}

export function useUser() {
  return useContext(UserContext);
}
