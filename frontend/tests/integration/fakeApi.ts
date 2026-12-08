import { vi } from 'vitest';

/**
 * Minimal in-memory HTTP fake for integration tests. Routes are matched on method and
 * pathname; handlers can keep state between calls so multi-step journeys behave like the
 * real FastAPI backend (idempotent replays, status transitions, auth failures).
 */
export interface FakeRequest {
  method: string;
  url: URL;
  path: string;
  headers: Record<string, string>;
  body: unknown;
}

type Handler = (req: FakeRequest) => Response | Promise<Response>;

interface Route {
  method: string;
  pattern: string | RegExp;
  handler: Handler;
}

export function json(body: unknown, status = 200): Response {
  return new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** Backend error envelope: `{"error": {"code", "message"}}`. */
export function apiError(status: number, code: string, message: string): Response {
  return json({ error: { code, message } }, status);
}

function normalizeHeaders(headers: HeadersInit | undefined): Record<string, string> {
  if (!headers) return {};
  if (headers instanceof Headers) return Object.fromEntries(headers.entries());
  if (Array.isArray(headers)) return Object.fromEntries(headers);
  return { ...headers };
}

export function createFakeApi() {
  const routes: Route[] = [];
  const calls: FakeRequest[] = [];

  const matches = (route: Route, req: FakeRequest) =>
    route.method === req.method &&
    (typeof route.pattern === 'string' ? route.pattern === req.path : route.pattern.test(req.path));

  const api = {
    calls,
    /** Later registrations take precedence, so tests can override defaults. */
    on(method: string, pattern: string | RegExp, handler: Handler) {
      routes.unshift({ method, pattern, handler });
      return api;
    },
    callsTo(method: string, path: string | RegExp): FakeRequest[] {
      return calls.filter(
        (call) =>
          call.method === method &&
          (typeof path === 'string' ? call.path === path : path.test(call.path)),
      );
    },
    install() {
      return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        const url = new URL(String(input), 'http://localhost');
        const rawBody = init?.body;
        let body: unknown = undefined;
        if (typeof rawBody === 'string' && rawBody.length > 0) {
          try {
            body = JSON.parse(rawBody);
          } catch {
            body = rawBody;
          }
        }
        const req: FakeRequest = {
          method: (init?.method ?? 'GET').toUpperCase(),
          url,
          path: url.pathname,
          headers: normalizeHeaders(init?.headers),
          body,
        };
        calls.push(req);

        const route = routes.find((candidate) => matches(candidate, req));
        if (route) return route.handler(req);
        if (req.path === '/health') return json({ status: 'ok' });
        return apiError(404, 'not_found', `No fake route for ${req.method} ${req.path}`);
      });
    },
  };

  return api;
}

export type FakeApi = ReturnType<typeof createFakeApi>;
