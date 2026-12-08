/**
 * Shared API error handling for the backend error envelope documented in
 * `docs/api/README.md`: `{"error": {"code": string, "message": string, "details"?: [...]}}`.
 */

export const NETWORK_ERROR_MESSAGE =
  "We couldn't reach the server. Check your connection and try again.";

export class ApiError extends Error {
  /** HTTP status, or 0 when the request never reached the server. */
  status: number;
  /** Stable machine-readable backend code (e.g. `conflict`), when provided. */
  code: string | null;

  constructor(message: string, status: number, code: string | null = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

interface ErrorEnvelope {
  error?: { code?: unknown; message?: unknown };
  detail?: unknown;
  message?: unknown;
}

function asText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/** Read `error.code` and `error.message` from a failed response, tolerating non-JSON bodies. */
export async function readErrorEnvelope(
  response: Response,
): Promise<{ code: string | null; message: string | null }> {
  try {
    const body = (await response.json()) as ErrorEnvelope;
    return {
      code: asText(body.error?.code),
      message: asText(body.error?.message) ?? asText(body.detail) ?? asText(body.message),
    };
  } catch {
    return { code: null, message: null };
  }
}

export interface ApiErrorOptions {
  /**
   * Show the backend message to the user (default). Public catalog pages pass `false` so
   * customers see friendly copy instead of operational messages such as missing settings.
   */
  useServerMessage?: boolean;
}

/** Build an ApiError from a non-OK response. */
export async function toApiError(
  response: Response,
  fallbackMessage: string,
  { useServerMessage = true }: ApiErrorOptions = {},
): Promise<ApiError> {
  const { code, message } = await readErrorEnvelope(response);
  const text =
    (useServerMessage && message) || `${fallbackMessage} (HTTP ${response.status}).`;
  return new ApiError(text, response.status, code);
}

/** `fetch` that turns connection failures into an ApiError with a friendly message. */
export async function apiFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(input, init);
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    throw new ApiError(NETWORK_ERROR_MESSAGE, 0, 'network_error');
  }
}
