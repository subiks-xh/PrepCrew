/**
 * Defensive JSON extraction for LLM output.
 *
 * Open-weight models served through Groq wrap JSON in prose or markdown fences
 * a meaningful percentage of the time, even with `response_format` set. These
 * helpers recover a parseable payload instead of failing the request.
 */

/** Strip markdown code fences and surrounding prose, then parse. */
export function extractJson<T = unknown>(raw: string): T {
  const candidates = jsonCandidates(raw);
  let lastError: unknown;

  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate) as T;
    } catch (err) {
      lastError = err;
    }
  }

  throw new JsonParseError(
    `Could not parse JSON from model output: ${lastError instanceof Error ? lastError.message : "unknown error"}`,
    raw
  );
}

export class JsonParseError extends Error {
  readonly raw: string;
  constructor(message: string, raw: string) {
    super(message);
    this.name = "JsonParseError";
    this.raw = raw;
  }
}

/**
 * Ordered list of strings worth trying, most-likely-to-parse first:
 * the raw text, the contents of any code fence, and the outermost
 * balanced `{...}` / `[...]` span.
 */
export function jsonCandidates(raw: string): string[] {
  const text = (raw ?? "").trim();
  if (!text) return [];

  const out: string[] = [text];

  const fence = text.match(/```(?:json|javascript|js)?\s*([\s\S]*?)```/i);
  if (fence?.[1]?.trim()) out.push(fence[1].trim());

  const balanced = firstBalancedSpan(text);
  if (balanced) out.push(balanced);

  const repaired = balanced ? stripTrailingCommas(balanced) : null;
  if (repaired) out.push(repaired);

  return [...new Set(out)];
}

/** Find the first balanced `{...}` or `[...]` span, ignoring brackets in strings. */
export function firstBalancedSpan(text: string): string | null {
  const open = text.search(/[[{]/);
  if (open === -1) return null;

  const openCh = text[open];
  const closeCh = openCh === "{" ? "}" : "]";

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = open; i < text.length; i++) {
    const ch = text[i];

    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }

    if (ch === '"') inString = true;
    else if (ch === openCh) depth++;
    else if (ch === closeCh) {
      depth--;
      if (depth === 0) return text.slice(open, i + 1);
    }
  }

  return null;
}

/** Remove `,` immediately before `}` or `]` — a common model slip. */
export function stripTrailingCommas(text: string): string {
  return text.replace(/,(\s*[}\]])/g, "$1");
}

/** `true` when the value looks like a non-empty object/array. */
export function isPopulatedObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) && Object.keys(value).length > 0;
}

export function asStringArray(value: unknown, max = 20): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
    .map((v) => v.trim())
    .slice(0, max);
}

/** Clamp a model-supplied number into a sane range, tolerating strings. */
export function toBoundedNumber(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === "string" ? Number.parseFloat(value) : (value as number);
  if (typeof n !== "number" || !Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}
