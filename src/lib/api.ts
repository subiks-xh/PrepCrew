/**
 * Client-side API helper.
 *
 * Every endpoint returns either a payload or `{ error: { message } }`, so this
 * is the single place that turns a failed response into a message the UI can
 * actually show the student instead of a generic "something went wrong".
 */

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status: number, code = "error") {
    super(message);
    this.name = "ApiClientError";
    this.status = status;
    this.code = code;
  }

  /** `true` for 401s, which the UI resolves by sending the user home. */
  get isUnauthorized() {
    return this.status === 401;
  }
}

interface ApiErrorBody {
  error?: { message?: string; code?: string };
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      credentials: "same-origin",
      cache: "no-store",
      ...init,
      headers: {
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
        ...(init?.headers ?? {}),
      },
    });
  } catch {
    throw new ApiClientError("Could not reach the server. Check your connection and try again.", 0, "network");
  }

  const body = (await res.json().catch(() => null)) as T | ApiErrorBody | null;

  if (!res.ok) {
    const err = body as ApiErrorBody | null;
    throw new ApiClientError(
      err?.error?.message ?? `Request failed with status ${res.status}`,
      res.status,
      err?.error?.code ?? "error"
    );
  }

  return body as T;
}

export function jsonPost<T>(path: string, body: unknown): Promise<T> {
  return api<T>(path, { method: "POST", body: JSON.stringify(body) });
}

export function jsonPut<T>(path: string, body: unknown): Promise<T> {
  return api<T>(path, { method: "PUT", body: JSON.stringify(body) });
}
