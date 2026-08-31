import { useCallback, useEffect, useState } from "react";
import { BrowserRouter, Navigate, Route, Routes, useNavigate } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { api, isSignedIn, onAuthChange, signOut } from "./api/client";
import type { User } from "./api/types";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { Layout } from "./components/Layout";
import { Login } from "./pages/Login";
import { Dashboard } from "./pages/Dashboard";
import { Drill } from "./pages/Drill";
import { Interview } from "./pages/Interview";
import { Resume } from "./pages/Resume";

const queryClient = new QueryClient();

function Shell() {
  const navigate = useNavigate();
  const [user, setUser] = useState<User | null>(null);
  const [checking, setChecking] = useState(isSignedIn());

  // Resolve the stored token on load so a refresh does not bounce to /login.
  useEffect(() => {
    if (!isSignedIn()) {
      setChecking(false);
      return;
    }
    let cancelled = false;
    api<{ user: User }>("/api/v1/auth/me")
      .then((data) => !cancelled && setUser(data.user))
      .catch(() => !cancelled && signOut())
      .finally(() => !cancelled && setChecking(false));
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(
    () =>
      onAuthChange((signedIn) => {
        if (!signedIn) {
          setUser(null);
          navigate("/login");
        }
      }),
    [navigate]
  );

  const onAuthed = useCallback((next: User) => setUser(next), []);

  if (checking) {
    return <p className="px-6 py-20 text-center text-sm text-gray-500">Checking your session…</p>;
  }

  if (!user) {
    return (
      <Routes>
        <Route path="*" element={<Login onAuthed={onAuthed} />} />
      </Routes>
    );
  }

  return (
    <Layout userName={user.name}>
      <Routes>
        <Route path="/" element={<Dashboard />} />
        <Route path="/drill" element={<Drill />} />
        <Route path="/interview" element={<Interview />} />
        <Route path="/resume" element={<Resume />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <Shell />
        </BrowserRouter>
      </QueryClientProvider>
    </ErrorBoundary>
  );
}
