/**
 * One place that talks to the backend.
 *
 * Every call goes through here, so auth, the error envelope and job polling are
 * implemented once instead of per screen.
 */

const BASE = import.meta.env.VITE_API_BASE_URL ?? "";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown
  ) {
    super(message);
  }
}

let accessToken: string | null = localStorage.getItem("prepcrew.access") ?? null;
let refreshToken: string | null = localStorage.getItem("prepcrew.refresh") ?? null;
const listeners = new Set<(signedIn: boolean) => void>();

export function onAuthChange(listener: (signedIn: boolean) => void): () => void {
  listeners.add(listener);
  // Arrow must return void: Set.delete returns a boolean, which React's effect
  // cleanup type rejects.
  return () => {
    listeners.delete(listener);
  };
}

export function isSignedIn(): boolean {
  return accessToken !== null;
}

export function setTokens(access: string | null, refresh?: string | null) {
  accessToken = access;
  if (refresh !== undefined) refreshToken = refresh;
  if (access) localStorage.setItem("prepcrew.access", access);
  else localStorage.removeItem("prepcrew.access");
  if (refresh) localStorage.setItem("prepcrew.refresh", refresh);
  else if (refresh === null) localStorage.removeItem("prepcrew.refresh");
  for (const listener of listeners) listener(access !== null);
}

export function signOut() {
  setTokens(null, null);
}

async function raw(path: string, init: RequestInit, useAuth: boolean): Promise<Response> {
  return fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      ...(init.body ? { "content-type": "application/json" } : {}),
      ...(useAuth && accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
      ...init.headers,
    },
  });
}

async function refreshOnce(): Promise<boolean> {
  if (!refreshToken) return false;
  const response = await raw(
    "/api/v1/auth/refresh",
    { method: "POST", body: JSON.stringify({ refreshToken }) },
    false
  );
  if (!response.ok) {
    signOut();
    return false;
  }
  const data = (await response.json()) as { accessToken: string; refreshToken: string };
  setTokens(data.accessToken, data.refreshToken);
  return true;
}

async function parseError(response: Response): Promise<ApiError> {
  let message = `Request failed with ${response.status}`;
  let code = "upstream_error";
  let details: unknown;
  try {
    const body = (await response.json()) as { error?: { message?: string; code?: string; details?: unknown } };
    message = body.error?.message ?? message;
    code = body.error?.code ?? code;
    details = body.error?.details;
  } catch {
    /* non-JSON response body */
  }
  return new ApiError(response.status, code, message, details);
}

/**
 * A request that transparently retries once on an expired access token.
 *
 * Without this, every user is logged out 15 minutes into a session even though
 * a valid refresh token is sitting in storage.
 */
export async function api<T>(path: string, init: RequestInit = {}, useAuth = true): Promise<T> {
  let response = await raw(path, init, useAuth);

  if (response.status === 401 && useAuth && (await refreshOnce())) {
    response = await raw(path, init, useAuth);
  }

  if (!response.ok) throw await parseError(response);
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}
