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

const ACCESS_KEY = "prepcrew.access";
const REFRESH_KEY = "prepcrew.refresh";

/**
 * Tokens are read from storage on every access rather than cached in a module
 * variable. A cached copy goes stale the moment anything else writes storage —
 * a second tab signing out, or the refresh flow — and the app then keeps
 * sending a token that is no longer current.
 */
function getAccessToken(): string | null {
  return localStorage.getItem(ACCESS_KEY);
}
function getRefreshToken(): string | null {
  return localStorage.getItem(REFRESH_KEY);
}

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
  return getAccessToken() !== null;
}

export function setTokens(access: string | null, refresh?: string | null) {
  if (access) localStorage.setItem(ACCESS_KEY, access);
  else localStorage.removeItem(ACCESS_KEY);

  if (refresh) localStorage.setItem(REFRESH_KEY, refresh);
  else if (refresh === null) localStorage.removeItem(REFRESH_KEY);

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
      ...(useAuth && getAccessToken() ? { authorization: `Bearer ${getAccessToken()}` } : {}),
      ...init.headers,
    },
  });
}

async function refreshOnce(): Promise<boolean> {
  const current = getRefreshToken();
  if (!current) return false;
  const response = await raw(
    "/api/v1/auth/refresh",
    { method: "POST", body: JSON.stringify({ refreshToken: current }) },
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
