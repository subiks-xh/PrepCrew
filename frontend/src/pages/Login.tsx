import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { api, setTokens } from "../api/client";
import type { User } from "../api/types";

export function Login({ onAuthed }: { onAuthed: (user: User) => void }) {
  const navigate = useNavigate();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [companies, setCompanies] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const path = mode === "login" ? "/api/v1/auth/login" : "/api/v1/auth/register";
      const body =
        mode === "login"
          ? { email, password }
          : {
              name,
              email,
              password,
              targetCompanies: companies.split(",").map((c) => c.trim()).filter(Boolean),
            };
      const data = await api<{ user: User; accessToken: string; refreshToken: string }>(
        path,
        { method: "POST", body: JSON.stringify(body) },
        false
      );
      setTokens(data.accessToken, data.refreshToken);
      onAuthed(data.user);
      navigate("/");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6">
      <h1 className="text-3xl font-black tracking-tight">
        Prep<span className="text-indigo-400">Crew</span>
      </h1>
      <p className="mt-2 text-sm text-gray-400">
        Four agents that share one memory of how you perform — diagnosis, drills,
        mock interviews and resume review.
      </p>

      <form onSubmit={submit} className="mt-8 space-y-4" noValidate>
        <div className="flex gap-1 rounded-lg bg-white/5 p-1" role="tablist" aria-label="Sign in or register">
          {(["login", "register"] as const).map((value) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={mode === value}
              onClick={() => setMode(value)}
              className={`flex-1 rounded-md px-3 py-1.5 text-sm font-medium ${
                mode === value ? "bg-indigo-500 text-white" : "text-gray-400"
              }`}
            >
              {value === "login" ? "Sign in" : "Register"}
            </button>
          ))}
        </div>

        {mode === "register" && (
          <Field label="Name" id="name" value={name} onChange={setName} autoComplete="name" required />
        )}
        <Field label="Email" id="email" type="email" value={email} onChange={setEmail} autoComplete="email" required />
        <Field
          label="Password"
          id="password"
          type="password"
          value={password}
          onChange={setPassword}
          autoComplete={mode === "login" ? "current-password" : "new-password"}
          hint={mode === "register" ? "At least 8 characters" : undefined}
          required
        />
        {mode === "register" && (
          <Field
            label="Target companies"
            id="companies"
            value={companies}
            onChange={setCompanies}
            hint="Optional, comma separated"
          />
        )}

        {error && (
          <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={busy}
          className="w-full rounded-lg bg-indigo-500 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-400 disabled:opacity-60"
        >
          {busy ? "Working…" : mode === "login" ? "Sign in" : "Create account"}
        </button>
      </form>
    </div>
  );
}

function Field({
  label,
  id,
  value,
  onChange,
  type = "text",
  hint,
  required,
  autoComplete,
}: {
  label: string;
  id: string;
  value: string;
  onChange: (value: string) => void;
  type?: string;
  hint?: string;
  required?: boolean;
  autoComplete?: string;
}) {
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-gray-300">
        {label}
      </label>
      <input
        id={id}
        type={type}
        value={value}
        required={required}
        autoComplete={autoComplete}
        onChange={(event) => onChange(event.target.value)}
        aria-describedby={hint ? `${id}-hint` : undefined}
        className="mt-1.5 w-full rounded-lg border border-white/10 bg-gray-900 px-3 py-2 text-sm outline-none focus:border-indigo-400"
      />
      {hint && (
        <p id={`${id}-hint`} className="mt-1 text-xs text-gray-500">
          {hint}
        </p>
      )}
    </div>
  );
}
